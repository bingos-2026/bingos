'use strict';
'require view';
'require fs';
'require poll';
'require request';
'require rpc';
'require ui';
'require bingo.common as td';

/*
 * Bingo home dashboard. Only router data by default. The opt-in apps card lists whatever
 * plugins are running: name from the menu, state from procd, no polling of the plugins.
 */

const T = td.T, icon = td.icon, esc = td.esc;
/* 采样窗口：2 秒一个点，150 个点 = 最近 5 分钟历史（原来是 60 点 / 2 分钟） */
const N = 150;
const RING = 2 * Math.PI * 24;

/* One line of what matters most for the popular apps, read from their config (never their API);
 * every other app shows name and state only. Keyed by procd service name. */
const MODE = {
	rule: T('按规则', 'Rule'), global: T('全局', 'Global'), direct: T('直连', 'Direct'), all: T('全局', 'Global'), custom: T('自定义', 'Custom'),
	gfw: T('GFW 列表', 'GFW list'), gfwlist: T('GFW 列表', 'GFW list'), router: T('绕过大陆', 'Bypass mainland'), bypass_mainland_china: T('绕过大陆', 'Bypass mainland'),
	proxy_mainland_china: T('只代理大陆', 'Mainland only'), oversea: T('海外模式', 'Overseas'),
	none: T('未接管 DNS', 'DNS not taken over'), redirect: T('接管 53 端口', 'Takes over port 53'), 'dnsmasq-upstream': T('dnsmasq 上游', 'dnsmasq upstream'), exchange: T('替换 dnsmasq', 'Replaces dnsmasq')
};
const sec = (cfg, s) => s[0] == '@' ? td.uciType(cfg, s.slice(1)).then(a => Object.values(a)[0] || {}) : td.uciSection(cfg, s);
const plain = (cfg, s, f) => () => sec(cfg, s).then(c => ({ sub: f(c) }));
/* current node: the section named in `key`, shown by its `label` field */
const node = (cfg, s, key, label, more) => () => sec(cfg, s).then(c => (c[key] && c[key] != 'nil' ? td.uciSection(cfg, c[key]) : Promise.resolve({}))
	.then(n => ({ sub: [ n[label] || (c[key] != 'nil' && c[key]) || T('未选节点', 'No node'), more && more(c) ].filter(Boolean).join(' · ') })));
const panel = port => ({ link: `http://${location.hostname}:${port}/` });
const shares = (cfg, type) => () => Promise.all([ td.uciType(cfg, type), td.mounts() ]).then(([ s, m ]) => {
	const list = Object.values(s).filter(x => x.path);
	const disk = p => m.filter(x => x.mount == '/' || x.mount == p || p.indexOf(x.mount + '/') == 0).sort((a, b) => b.mount.length - a.mount.length)[0];
	const d = list.map(x => disk(x.path)).find(Boolean);
	return { sub: list.map(x => x.name).join(' · '), rt: d && d.size ? T(`剩余 ${td.bytes(d.avail)} / 共 ${td.bytes(d.size)}`, `${td.bytes(d.avail)} free of ${td.bytes(d.size)}`) : '' };
});
const APPS = {
	openclash: () => td.uciSection('openclash', 'config').then(c => ({
		sub: String(c.en_mode || c.operation_mode || '').replace(/^fake-ip/, 'Fake-IP').replace(/^redir-host/, 'Redir-Host').replace(/-(tun|mix)$/, s => ' · ' + s.slice(1).toUpperCase()),
		seg: c.proxy_mode || 'rule' })),
	passwall: node('passwall', '@global', 'tcp_node', 'remarks'),
	passwall2: node('passwall2', '@global', 'node', 'remarks'),
	shadowsocksr: node('shadowsocksr', '@global', 'global_server', 'alias', c => MODE[c.run_mode]),
	homeproxy: node('homeproxy', 'config', 'main_node', 'label', c => MODE[c.routing_mode]),
	nikki: plain('nikki', 'mixin', c => MODE[c.mode]),
	adguardhome: () => td.uciSection('AdGuardHome', 'AdGuardHome').then(c => Object.assign({ sub: MODE[c.redirect] }, panel(c.httpport || 3000))),
	openbox: () => td.readFile('/opt/open-box/data/panel-port').then(p => panel(+String(p || '').trim() || 2026)),
	mosdns: plain('mosdns', 'config', c => c.listen_port && T('端口 ', 'Port ') + c.listen_port),
	smartdns: plain('smartdns', '@smartdns', c => c.port && T('端口 ', 'Port ') + c.port),
	bandix: plain('bandix', 'general', c => c.iface && T('监控 ', 'Watching ') + c.iface),
	ksmbd: shares('ksmbd', 'share'),
	samba4: shares('samba4', 'sambashare')
};
const PROTO = { dhcp: T('自动获取', 'DHCP'), pppoe: T('宽带拨号', 'PPPoE'), static: T('静态地址', 'Static'), dhcpv6: 'DHCPv6', qmi: T('移动网络', 'Cellular'), ncm: T('移动网络', 'Cellular'), modemmanager: T('移动网络', 'Cellular') };

return view.extend({
	load() {
		if (!td.active) {
			location.replace(L.url('admin/status/overview'));
			return new Promise(() => {});
		}

		return Promise.all([
			td.loadSettings(),
			td.board(),
			td.sysinfo(),
			td.uplinks(),
			td.loadMenu().then(menu => Promise.all([ menu, td.menuHas(menu, 'network/wireless') ? td.wifiInfo() : null ])),
			td.uciType('firewall', 'defaults'),
			Promise.all([ 'mt7915e', 'mt7996e' ].map(m => td.readFile(`/sys/module/${m}/parameters/wed_enable`))).then(l => l.find(Boolean)),   // Wi-Fi 6 / Wi-Fi 7 MediaTek
			td.readFile('/proc/sys/net/ipv4/tcp_congestion_control'),
			td.readFile('/proc/stat'),
			td.readFile('/proc/net/dev')
		]);
	},

	render([ conf, board, info, up, [ menu, wifi ], fw, wed, cc, stat, dev ]) {
		const apps = td.flatten(menu).filter(p => p.group == 'apps' && p.path != 'admin/apps');
		/* 多WAN 数据：up.wan 是有线侧（字段与旧 wan() 一致），up.relay 是中继侧 */
		const wan = up && up.wan;
		const relay = (up && up.relay) || { exists: false, up: false };
		const mode = wan && wan.up ? wan.mode : 'wan';
		const software = td.software(menu);

		this.s = {
			inBytes: conf.rate_unit == 'byte',
			down: new Array(N).fill(0), up: new Array(N).fill(0),
			rdown: new Array(N).fill(0), rup: new Array(N).fill(0),   // 中继（wwan）两条曲线的采样
			/* 每个采样点对应的真实时刻（Date.now()），横轴刻度用它显示 HH:MM:SS */
			ts: new Array(N).fill(Date.now()),
			last: null, lastR: null, cpu: td.cpuStat(stat), cpuPct: null, wan: wan, relay: relay, wifi: wifi || { radios: {}, aps: [] }, info: info, board: board,
			clients: [], ping: null, apps: apps, hasWifi: !!(wifi && Object.keys(wifi.radios).length), mode: mode
		};

		const fwd = Object.values(fw || {})[0] || {};
		const tags = [];
		/* 硬件流量卸载条目已按要求移除，只保留软件卸载等其余标签 */
		/* 用户要求：路由器状态卡不显示流量卸载类标签（硬件/软件均已移除） */
		if (/^Y/.test(wed || '')) tags.push(T('无线加速 WED', 'Wireless offload (WED)'));
		if (/bbr/.test(cc || '')) tags.push(T('BBR 拥塞控制', 'BBR congestion control'));
		this.s.tags = tags;

		let n = 1;
		const card = (key, cls, inner) => !td.cardOn(conf, key) ? '' : `<section class="td-card ${cls}" data-card="${key}" style="--i:${n++}">${inner}</section>`;
		const col = c => c.length ? `<div class="td-col">${c.join('')}</div>` : '';

		/* Topology follows how this box is wired: main router (upstream → this → devices) or
		 * side router / AP, which hangs off the main router next to the other devices.
		 * 多WAN（中继配置存在）：上级区域两行节点——有线（wan）+ 无线中继（wwan），状态各自联动。 */
		const UP = { wan: [ 'modem', T('有线网络', 'Wired network') ], sta: [ 'wifi', T('上级 Wi‑Fi', 'Upstream Wi‑Fi') ], side: [ 'router', T('主路由', 'Main router') ] }[mode];
		const link = (attr, tid) => `<div class="td-link"${attr}><span class="t" id="${tid}">&nbsp;</span><div class="ln"><i></i><i></i></div></div>`;
		const nUpWire = `<div class="td-node" id="td-up-node"><div class="ic" id="td-up-icon">${icon(UP[0])}</div><b id="td-up-title">${esc(UP[1])}</b><small id="td-proto">—</small></div>`;
		/* 中继节点：只有 relay.exists 时渲染；SSID 由 refreshSta() 异步补齐 */
		const nUpRelay = relay.exists
			? `<div class="td-node" id="td-up-node2"><div class="ic" id="td-up-icon2">${icon('wifi')}</div><b id="td-up-title2">${esc(relay.ssid || T('无线中继', 'Wi‑Fi relay'))}</b><small id="td-proto2">—</small></div>`
			: '';
		const nUp = (mode == 'side') ? nUpWire
			: (relay.exists ? `<div class="td-up-multi">${nUpWire}${nUpRelay}</div>` : nUpWire);
		const nMe = `<div class="td-node me"><div class="ic">${icon('router')}</div><b>${esc(board.hostname || 'OpenWrt')}</b><small id="td-router-role">${esc(mode == 'side' ? T('旁路由', 'Side router') : T('这台路由器', 'This router'))}</small></div>`;
		const nDev = `<div class="td-node"><div class="ic">${icon('devices')}</div><b id="td-ndev">—</b><small id="td-ndev-s">&nbsp;</small></div>`;
		const lUp = link(' id="td-link-up"', 'td-lat'), lLan = link('', 'td-lan-t');
		const topo = mode == 'side' ? nMe + lUp + nUp + lLan + nDev : nUp + lUp + nMe + lLan + nDev;
		/* A side router receives and resends the same packets on one LAN port, so "down/up" would just
		 * be the same number twice: show one "forwarded" figure instead. */
		const rate = (id, label, cls) => `<div class="td-rate${cls || ''}"><small><i></i>${esc(label)}</small><span class="td-big" id="td-${id}">0</span><span class="td-unit" id="td-${id}-u">Kbps</span></div>`;
		const rates = (mode == 'side' ? rate('down', T('经过本机', 'Through this box'))
		                              : rate('down', T('下载', 'Download')) + rate('up', T('上传', 'Upload'), ' up'))
			+ `<div class="td-rate boot"><small>${esc(T('本次开机', 'Since boot'))}</small><span id="td-boot">—</span></div>`;
		const os = board.release ? `${board.release.distribution} ${board.release.version}` : 'OpenWrt';

		/* 信息区：单WAN（无中继配置）沿用原有 id 不变；多WAN（中继配置存在）分「有线 / 无线中继」两组，
		 * 各组一套 id（td-wanip-wan / td-wanip-relay …），由 paintStatic()/pingGateway() 按组写入。 */
		const wanLabel = mode == 'side' ? T('本机地址', 'Address') : T('上网地址', 'WAN address');
		const factRow = (label, id) => `<div><dt>${esc(label)}</dt><dd id="${id}">—</dd></div>`;
		const grpHead = (name, dot) => `<div class="td-upgrp"><dt>${esc(name)}</dt><span class="td-dot" id="${dot}"></span></div>`;
		const facts = relay.exists
			? grpHead(T('有线', 'Wired'), 'td-upgrp-wan-dot')
				+ factRow(wanLabel, 'td-wanip-wan') + factRow(T('网关延迟', 'Gateway latency'), 'td-ping-wan')
				+ factRow('DNS', 'td-dns-wan') + factRow(T('已连接', 'Connected for'), 'td-wanup-wan')
				+ grpHead(T('无线中继', 'Wi‑Fi relay'), 'td-upgrp-relay-dot')
				+ factRow(wanLabel, 'td-wanip-relay') + factRow(T('网关延迟', 'Gateway latency'), 'td-ping-relay')
				+ factRow('DNS', 'td-dns-relay') + factRow(T('已连接', 'Connected for'), 'td-wanup-relay')
			: factRow(wanLabel, 'td-wanip') + factRow(T('网关延迟', 'Gateway latency'), 'td-ping')
				+ factRow('DNS', 'td-dns') + factRow(T('已连接', 'Connected for'), 'td-wanup');

		/* 卡片头部统计行：累计流量（有线 wan + 中继 wwan 字节总量，与 sample() 同数据源）+ 当前实时速率 */
		const clsRow = `<div class="td-cls" id="td-cls">
				<span><i class="lg-wan"></i>${esc(T('上行累计', 'Up total'))} <b id="td-sum-up">—</b> · ${esc(T('下行累计', 'Down total'))} <b id="td-sum-down">—</b></span>
				<span>${esc(T('上行', 'Up'))} <b id="td-cur-up">—</b> · ${esc(T('下行', 'Down'))} <b id="td-cur-down">—</b></span>
			</div>`;
		const rateCard = card('rate', 'k-rate', `
					<div class="td-card-h"><h3>${esc(T('实时速率', 'Live traffic'))}</h3><span class="td-legend"><span><i class="lg-wan"></i>${esc(T('有线', 'Wired'))}</span><span id="td-lg-relay"${relay.exists ? '' : ' style="display:none"'}><i class="lg-relay"></i>${esc(T('中继', 'Relay'))}</span></span><span class="td-muted">${esc(T('最近 5 分钟', 'Last 5 minutes'))}</span></div>
					<div class="td-rates">${rates}</div>
					${clsRow}
					<svg class="td-chart" id="td-chart" viewBox="0 0 600 160" preserveAspectRatio="none" aria-hidden="true">
						<defs><linearGradient id="td-gd" x1="0" y1="0" x2="0" y2="1"><stop offset="0" style="stop-color:var(--accent);stop-opacity:.26"/><stop offset="1" style="stop-color:var(--accent);stop-opacity:0"/></linearGradient><linearGradient id="td-gr" x1="0" y1="0" x2="0" y2="1"><stop offset="0" style="stop-color:var(--second);stop-opacity:.18"/><stop offset="1" style="stop-color:var(--second);stop-opacity:0"/></linearGradient></defs>
						<g class="td-grid" id="td-chart-grid"></g>
						<g class="td-ax" id="td-chart-y"></g>
						<g class="td-ax" id="td-chart-x"></g>
						<path id="td-chart-fill" fill="url(#td-gd)"/>
						<path id="td-chart-relay-fill" fill="url(#td-gr)"/>
						<path id="td-chart-wan" fill="none" style="stroke:var(--accent)" stroke-width="2" vector-effect="non-scaling-stroke"/>
						<path id="td-chart-wan-up" fill="none" style="stroke:var(--accent)" stroke-width="1.4" stroke-dasharray="3 4" vector-effect="non-scaling-stroke"/>
						<path id="td-chart-relay" fill="none" style="stroke:var(--second)" stroke-width="2" vector-effect="non-scaling-stroke"/>
						<path id="td-chart-relay-up" fill="none" style="stroke:var(--second)" stroke-width="1.4" stroke-dasharray="3 4" vector-effect="non-scaling-stroke"/>
					</svg>`);

		/* 路由器状态卡移入顶部行（与网络连接并排）：三个环形图 + 特性标签，存储空间并入本卡（分隔小标题之后） */
		const sysCard = card('sys', 'k-sys', `
					<div class="td-card-h"><h3>${esc(T('路由器状态', 'Router status'))}</h3></div>
					<div class="td-rings">
						${this.ring('cpu', T('处理器', 'CPU'))}
						${this.ring('mem', T('内存', 'Memory'))}
						${this.ring('temp', T('温度', 'Temperature'), 'warm')}
					</div>
					<div class="td-tags" id="td-tags"></div>
					<!-- 信息区：MAC/版本/在线人数等，两列紧凑排版（样式见 .td-sysfacts） -->
					<dl class="td-facts td-sysfacts">
						<div><dt>${esc(T('MAC 地址', 'MAC address'))}</dt><dd id="td-sys-mac">—</dd></div>
						<div><dt>${esc(T('软件版本', 'Software version'))}</dt><dd id="td-sys-ver">—</dd></div>
						<div><dt>${esc(T('系统空间', 'Storage'))}</dt><dd id="td-sys-disk">—</dd></div>
						<div><dt>${esc(T('在线用户', 'Online users'))}</dt><dd id="td-sys-n">—</dd></div>
						<div><dt>${esc(T('有线用户', 'Wired users'))}</dt><dd id="td-sys-wired">—</dd></div>
						<div><dt>Wi‑Fi ${esc(T('用户', 'users'))}</dt><dd id="td-sys-wifi">—</dd></div>
					</dl>`);

		/* Cards below the top row, in reading order. Each goes into whichever column is shorter so far
		 * (rough heights), so the two columns stay balanced whatever is hidden or missing. */
		/* 卡片进入较矮的一列（粗略估高），两列保持均衡；具体等高由 CSS 的 flex 拉伸兜底 */
		const H = { ports: 6, wifi: 4, apps: 3, dev: 2, rate: 4, actions: 3 }, cols = [ [], [] ], h = [ 0, 0 ];
		for (const [ k, html ] of [
			[ 'ports', card('ports', 'k-ports', `
					<div class="td-card-h"><h3>${esc(T('网口', 'Ports'))}</h3><span class="td-muted" id="td-ports-n"></span></div>
					<dl class="td-kv" id="td-ports"></dl>`) ],
			[ 'dev', card('dev', 'k-dev', `
					<div class="td-card-h"><h3>${esc(T('在线设备', 'Online devices'))}</h3><a href="${L.url('admin/clients')}">${esc(T('全部', 'All'))}${icon('chev')}</a></div>
					<div id="td-devs"><div class="td-empty-row">${esc(T('正在读取…', 'Loading…'))}</div></div>`) ],
			[ 'wifi', this.s.hasWifi ? card('wifi', 'k-wifi', `
					<div class="td-card-h"><h3>Wi‑Fi</h3><a href="${L.url('admin/network/wireless')}">${esc(T('设置', 'Settings'))}${icon('chev')}</a></div>
					<div id="td-wifi"></div>`) : '' ],
			[ 'apps', apps.length ? card('apps', 'k-apps', `
					<div class="td-card-h"><h3>${esc(T('应用', 'Apps'))}</h3><a href="${L.url('admin/apps')}">${esc(T('全部', 'All'))}${icon('chev')}</a></div>
					<div id="td-apps"><div class="td-empty-row">${esc(T('正在读取…', 'Loading…'))}</div></div>`) : '' ],
			/* 实时速率卡移入两列流，放在在线设备之后（图表随卡片宽度自适应拉伸） */
			[ 'rate', rateCard ],
			[ 'actions', card('actions', 'k-actions', `
					<div class="td-card-h"><h3>${esc(T('常用操作', 'Quick actions'))}</h3></div>
					<div class="td-acts">
						${this.act('admin/system/flash', 'backup', T('备份配置', 'Back up'))}
						${software ? this.act('admin/' + software, 'box', T('软件包', 'Software')) : ''}
						${this.act('admin/network/diagnostics', 'pulse', T('网络诊断', 'Diagnostics'))}
						${this.act('admin/status/logs', 'doc', T('查看日志', 'Logs'))}
					</div>`) ]
		]) if (html) { const c = h[1] < h[0] ? 1 : 0; cols[c].push(html); h[c] += H[k]; }

		const root = td.html(`<div class="td-home">
			<div class="td-head">
				<div>
					<p class="td-eyebrow" id="td-today"></p>
					<h1 class="td-serif" id="td-greet">${esc(T('你好', 'Hello'))}</h1>
					<p class="td-sub" id="td-summary">&nbsp;</p>
				</div>
				<a class="btn" href="${L.url('admin/system/reboot')}">${icon('refresh')}${esc(T('重启路由器', 'Reboot'))}</a>
			</div>

			<div class="td-grid"><div class="td-pair">
				<section class="td-card k-conn" data-card="conn">
					<div class="td-card-h"><h3>${esc(T('网络连接', 'Connection'))}</h3><span class="td-chip" id="td-conn-chip"></span></div>
					<div class="td-topo">${topo}</div>
					<dl class="td-facts">${facts}</dl>
					<div class="td-lines" id="td-lines"></div>
				</section>

				${sysCard}
			</div><div class="td-cols">${col(cols[0])}${col(cols[1])}</div></div>
		</div>`);

		this.root = root;
		this.$ = id => root.querySelector('#' + id);

		this.greet();
		this.paintStatic();
		this.paintSys();
		this.refreshSta();
		this.paintWifi(this.s.wifi);
		this.paintDisk();
		this.refreshPorts();
		this.ticks = 0;
		this.sample(dev, info);
		this.refreshClients();
		this.pingGateway();

		poll.add(L.bind(this.tick, this), 2);
		poll.add(L.bind(this.slow, this), 10);

		this.paintApps();

		/* 窗口尺寸变化时重绘图表（SVG 是矢量拉伸，刻度文字需要重排） */
		this._onResize = L.bind(this.drawChart, this);
		window.addEventListener('resize', this._onResize);

		requestAnimationFrame(() => requestAnimationFrame(() => this.paintRings()));

		return root;
	},

	ring(key, label, cls) {
		return `<div class="td-ring"><svg viewBox="0 0 58 58"><circle class="bg" cx="29" cy="29" r="24"/><circle class="fg ${cls || ''}" id="td-ring-${key}" cx="29" cy="29" r="24" style="stroke-dasharray:${RING};stroke-dashoffset:${RING}"/></svg><div><b id="td-ring-${key}-v">—</b><small id="td-ring-${key}-l">${esc(label)}</small></div></div>`;
	},

	act(path, ic, title) {
		return `<a class="td-act" href="${L.url(path)}">${icon(ic)}<b>${esc(title)}</b></a>`;
	},

	set(id, text) {
		const el = this.$(id);
		if (el && el.textContent !== String(text)) el.textContent = text;
	},

	/* innerHTML only when it changed: polled cards keep their DOM (and hover state) between ticks */
	put(el, html) {
		if (el && el._html !== html) el.innerHTML = el._html = html;
	},

	greet() {
		const d = new Date(), h = d.getHours();
		const hi = T(h < 5 ? '夜深了' : h < 11 ? '早上好' : h < 14 ? '中午好' : h < 18 ? '下午好' : '晚上好',
		             h < 12 ? 'Good morning' : h < 18 ? 'Good afternoon' : 'Good evening');
		/* 多WAN：任一条上行在线即算"网络正常" */
		const ok = (this.s.wan && this.s.wan.up) || (this.s.relay && this.s.relay.up);
		this.set('td-greet', ok ? hi + T('，一切都好', ', all good') : T('网络好像断开了', 'You seem to be offline'));
		this.set('td-today', td.ZH ? `星期${'日一二三四五六'[d.getDay()]} · ${d.getMonth() + 1} 月 ${d.getDate()} 日`
		                           : d.toLocaleDateString('en', { weekday: 'long', month: 'long', day: 'numeric' }));
	},

	paintStatic() {
		const w = this.s.wan, r = this.s.relay || {};

		/* PPPoE is terminated by this router, not by the upstream network. Keep the labels in sync
		 * when the WAN reconnects or fails over to a different protocol. */
		const dial = this.s.mode == 'wan' && w && w.proto == 'pppoe';
		if (this.s.mode == 'wan') {
			this.put(this.$('td-up-icon'), icon(dial ? 'globe' : 'modem'));
			this.set('td-up-title', dial ? T('互联网', 'Internet') : T('有线网络', 'Wired network'));
		}
		this.set('td-router-role', this.s.mode == 'side' ? T('旁路由', 'Side router') : dial ? T('本机拨号', 'PPPoE dial-up') : T('这台路由器', 'This router'));

		/* 路由器→设备连接线文案改由 refreshClients() 按实际客户端接入类型写（有线/WiFi/混合） */

		/* 多WAN 状态联动：总状态点=任一上行在线；有线/中继两行节点的状态点各自独立 */
		const wanOk = !!(w && w.up), relayOk = !!r.up;
		const ok = wanOk || relayOk, chip = this.$('td-conn-chip');
		if (this.$('td-up-node')) this.$('td-up-node').classList.toggle('bad', !wanOk);
		this.$('td-link-up').classList.toggle('down', !wanOk);
		if (chip.dataset.ok != String(ok)) {
			chip.dataset.ok = ok;
			chip.className = ok ? 'td-chip' : 'td-chip bad';
			chip.innerHTML = ok ? `<span class="td-dot live"></span>${esc(T('畅通', 'Online'))}` : `<span class="td-dot"></span>${esc(T('未连接', 'Offline'))}`;
		}

		/* further lines (IPTV, a backup WAN): one quiet row each under the main one */
		const lines = ((w && w.more) || []).map(u => `<p><span class="td-dot"></span><b>${esc(u.name)}</b><span>${esc([ PROTO[u.proto] || u.proto, u.ip, u.uptime && td.duration(u.uptime) ].filter(Boolean).join(' · '))}</span></p>`).join('');
		this.put(this.$('td-lines'), lines);

		/* 中继节点行：SSID/信号/状态（多WAN 第二行 + 单中继模式的主节点都在 refreshSta 里更新） */
		this.refreshSta();

		/* 信息区写入：多WAN 分「有线/无线中继」两组（各自 id），单组沿用旧 id */
		const multi = !!r.exists;
		const FW = multi ? { ip: 'td-wanip-wan', ping: 'td-ping-wan', dns: 'td-dns-wan', up: 'td-wanup-wan', dot: 'td-upgrp-wan-dot' }
		                 : { ip: 'td-wanip', ping: 'td-ping', dns: 'td-dns', up: 'td-wanup' };
		const FR = { ip: 'td-wanip-relay', ping: 'td-ping-relay', dns: 'td-dns-relay', up: 'td-wanup-relay', dot: 'td-upgrp-relay-dot' };
		/* 分组标题状态点：在线亮色（live），离线灰色 */
		const dot = (id, on) => { const el = this.$(id); if (el) el.className = 'td-dot' + (on ? ' live' : ''); };
		/* 中继组：离线时地址等显示 —/离线文案，状态点灰；网关延迟暂无探测，固定显示 — */
		const paintRelay = () => {
			dot(FR.dot, relayOk);
			this.set(FR.ip, relayOk ? (r.ip || '—') : '—');
			/* 中继网关延迟：pingGateway() 探测结果（拿不到时显示 —） */
			this.set(FR.ping, relayOk ? (this.s.pingR || '—') : '—');
			this.set(FR.dns, relayOk && r.dns ? r.dns : '—');
			this.set(FR.up, relayOk && r.uptime ? td.duration(r.uptime) : relayOk ? '—' : T('离线', 'Offline'));
		};

		if (!ok) {
			this.set('td-proto', T('没有连接', 'Not connected'));
			if (multi) {
				[ FW, FR ].forEach(F => { [ F.ip, F.ping, F.dns ].forEach(id => this.set(id, '—')); this.set(F.up, T('离线', 'Offline')); dot(F.dot, false); });
			} else [ 'td-wanip', 'td-dns', 'td-wanup', 'td-ping' ].forEach(id => this.set(id, '—'));   // not the last connection's values
			this.set('td-lat', T('未连接', 'Offline'));
			return;
		}

		if (!wanOk) {
			/* 有线断、中继兜底在线：单组沿用旧行为（地址栏显示中继侧 IP）；多WAN 时有线组照常显示离线文案，中继组显示实际地址 */
			this.set('td-proto', T('未连接', 'Disconnected'));
			if (multi) {
				[ FW.ip, FW.ping, FW.dns ].forEach(id => this.set(id, '—'));
				this.set(FW.up, T('离线', 'Offline'));
				dot(FW.dot, false);
				paintRelay();
			} else {
				this.set('td-wanip', r.ip || '—');
				this.set('td-dns', '—');
				this.set('td-wanup', '—');
			}
			this.set('td-lat', T('已连接', 'Connected'));
			return;
		}

		/* 上网方式 → 连接状态（用户要求：节点小字显示连接状态而非 proto 名） */
		this.set('td-proto', this.s.mode == 'side' ? w.gw || '—' : T('已连接', 'Connected'));
		dot(FW.dot, true);
		this.set(FW.ip, w.ip || w.ip6 || '—');
		this.set(FW.dns, td.dnsName(w.dns, w.gw, this.s.mode == 'side' ? T('主路由', 'Main router') : null));
		this.set(FW.up, w.uptime ? td.duration(w.uptime) : '—');
		if (multi) paintRelay();

		this.paintTags();
	},

	/* ---------- 中继（STA）状态联动：读 uplinks() 给的 relay 数据，不再自己探测 ----------
	 * 多WAN：更新第二行节点（td-up-node2）的 SSID、信号与在线状态；
	 * 单中继模式（mode=='sta'）：主节点同样展示 SSID 与信号。 */
	refreshSta() {
		const r = this.s.relay || {};
		const ssid = String(r.ssid || '');
		const short = ssid ? (ssid.length > 20 ? ssid.slice(0, 20) + '…' : ssid) : T('上级 Wi‑Fi', 'Upstream Wi‑Fi');
		const sigTxt = r.up
			? (r.signal != null ? T(`信号 ${r.signal}%`, `${r.signal}% signal`) : T('已连接', 'Connected'))
			: T('未连接', 'Offline');

		const n2 = this.$('td-up-node2');
		if (n2) {
			n2.classList.toggle('bad', !r.up);
			this.set('td-up-title2', short);
			this.set('td-proto2', sigTxt);
		}

		if (this.s.mode == 'sta') {
			this.set('td-up-title', short);
			this.set('td-proto', r.up
				? (r.signal != null ? T(`无线中继 · 信号 ${r.signal}%`, `Wi‑Fi uplink · ${r.signal}% signal`) : T('无线中继', 'Wi‑Fi uplink'))
				: T('未连接', 'Offline'));
		}
	},

	paintTags() {
		const box = this.$('td-tags');
		this.put(box, this.s.tags.map(t => `<span class="td-tag">${icon('check')}${esc(t)}</span>`).join(''));
	},

	paintWifi(wifi) {
		const box = this.$('td-wifi');
		this.s.wifi = wifi;
		if (!box) return;

		const radios = wifi.radios || {}, aps = wifi.aps || [];
		const devs = k => k + ' ' + T('台', k == 1 ? 'client' : 'clients');
		const guest = aps.find(a => (a.network || []).some(x => /guest/i.test(x)));
		/* A band with another name shows it on its tile. */
		const tile = (label, value, sub, off) => `<div${off ? ' class="off"' : ''}><dt>${esc(label)}</dt><dd>${esc(value)}</dd>${sub ? `<dd>${esc(sub)}</dd>` : ''}</div>`;

		/* 频段行逐行取各自 radio 上主 AP 的 SSID（radio0→2.4G 行、radio1→5G 行，按频段匹配不串行）；
		 * 卡片头部汇总显示总连接台数，而不是某一个 SSID。 */
		const tiles = Object.keys(radios).sort((a, b) => String((radios[a].config || {}).band).localeCompare(String((radios[b].config || {}).band))).map(r => {
			const c = radios[r].config || {}, iw = (radios[r].iwinfo || {});
			const on = radios[r].up && !c.disabled;
			const width = String(c.htmode || '').replace(/^[A-Z]+/, '');
			const mine = aps.filter(a => a.radio == r && a != guest);
			/* 本频段自己的 SSID：优先取该 radio 下第一个在线 AP 的 ssid，离线时取配置里的第一个 */
			const own = (mine.find(a => a.up) || mine[0] || {}).ssid || '';
			const label = td.bandName(c.band) + (own ? ' · ' + own : '');
			return tile(label,
				on ? devs(mine.reduce((a, ap) => a + ap.stations.length, 0)) : T('已关闭', 'Off'),
				on ? `${T('信道', 'Ch')} ${iw.channel || c.channel || 'auto'}${width ? ` · ${width} MHz` : ''}` : '', !on);
		});

		if (guest)
			tiles.push(tile(T('访客网络', 'Guest network'), guest.up ? devs(guest.stations.length) : T('未开启', 'Off'), guest.ssid, !guest.up));

		/* Wi‑Fi 卡：头部不再显示「N 台设备已连接」汇总，连接台数只在各频段行内显示 */
		this.put(box, (tiles.length ? `<dl class="td-kv">${tiles.join('')}</dl>` : ''));
	},

	/* ---------- ports and storage: ports, apps and the gateway ping every 30 s; storage comes with the system info we already poll ---------- */

	refreshPorts() {
		const box = this.$('td-ports');
		if (!box) return Promise.resolve();
		return td.ports(this.s.wan).then(list => {
			if (!list.length) return box.closest('.td-card').remove();   // nothing the kernel can tell us (swconfig)
			const lan = list.filter(p => !p.line);
			let k = 0;
			this.set('td-ports-n', T(`${list.filter(p => p.up).length} / ${list.length} 已接网线`, `${list.filter(p => p.up).length} of ${list.length} in use`));
			this.put(box, list.map(p => {
				const m = /^lan(\d+)$/.exec(p.name);
				const name = p.line || (m ? 'LAN ' + m[1] : lan.length > 1 ? 'LAN ' + ++k : 'LAN');
				const speed = !p.up ? T('未接网线', 'Unplugged') : p.speed > 0 ? (p.speed >= 1000 ? p.speed / 1000 + ' Gbps' : p.speed + ' Mbps') : T('已连接', 'Connected');
				return `<div${p.up ? '' : ' class="off"'}><dt>${esc(name)}</dt><dd>${esc(speed)}</dd></div>`;
			}).join(''));
		});
	},

	/* 路由器状态卡静态项：MAC 地址（有线 WAN 物理口）与固件版本 */
	paintSys() {
		const b = this.s.board || {}, rel = b.release || {};
		this.set('td-sys-ver', rel.description || [ rel.distribution, rel.version ].filter(Boolean).join(' ') || '—');
		const w = this.s.wan || {};
		/* WAN 口 MAC：ubus network.device status 直接取（fs.read 不允许读 /sys） */
		const port = String(w.port || w.device || 'wan').split('.')[0];
		const callDev = L.resolveDefault(rpc.declare({ object: 'network.device', method: 'status', params: [ 'name' ] })({ name: port && port != 'lo' ? port : 'wan' }), {});
		callDev.then(d => this.set('td-sys-mac', d && d.macaddr ? d.macaddr.toUpperCase() : '—'));
	},

	paintDisk() {
		/* 系统空间并入信息区（td-sys-disk）：只显示「剩余 X / 共 Y」一行，无进度条/独立区块 */
		const info = this.s.info || {};
		const d = info.root;
		if (!d || !d.total) { this.set('td-sys-disk', '—'); return; }
		const free = td.bytes((d.avail != null ? d.avail : d.free) * 1024), total = td.bytes(d.total * 1024);
		this.set('td-sys-disk', T(`剩余 ${free} / 共 ${total}`, `${free} free of ${total}`));
	},

	/* 路由器→设备链路延迟：各 ping 一台在线的有线 / WiFi 客户端（每 30s 随 pingGateway 节流）。
	 * 拓扑链路文案追加「有线 x ms / WiFi y ms」；取不到延迟时该类型不显示延迟。 */
	pingClients(online) {
		/* 每 3 个 tick（约 30s）才真正 ping 一次，避免频繁探测 */
		if (this.ticks % 3) return;
		const pick = conn => online.find(c => c.conn == conn && /^[0-9.]+$/.test(c.ip || ''));
		const lan = pick('lan'), wifi = pick('wifi');
		const one = c => !c ? Promise.resolve(null)
			: L.resolveDefault(fs.exec('/bin/ping', [ '-c', '1', '-W', '1', c.ip ]), {}).then(r => {
				const m = String((r || {}).stdout || '').match(/time[=<]([\d.]+)/);
				return m ? (+m[1] < 1 ? '<1' : Math.round(+m[1])) + ' ms' : null;
			});
		return Promise.all([ one(lan), one(wifi) ]).then(([ lv, wv ]) => {
			this.s.latLan = lv; this.s.latWifi = wv;
			this.paintLanLabel();
		});
	},

	/* 路由器→设备连接线文案：接入类型 + 各自延迟 */
	paintLanLabel() {
		const base = this.s.lanBase || T('有线', 'Wired');
		const parts = [];
		const c = this.s.clients || [];
		const wf = c.filter(x => x.conn == 'wifi').length, wd = c.length - wf;
		if (wd && this.s.latLan) parts.push(T('有线 ', 'Wired ') + this.s.latLan);
		if (wf && this.s.latWifi) parts.push('WiFi ' + this.s.latWifi);
		this.set('td-lan-t', base + (parts.length ? ' · ' + parts.join(' / ') : ''));
	},

	refreshClients() {
		return td.clients(this.s.wifi, this.s.wan).then(list => {
			const online = list.filter(c => c.online);
			this.s.clients = online;
			this.set('td-ndev', online.length + ' ' + T('台设备', online.length == 1 ? 'device' : 'devices'));
			this.set('td-ndev-s', online.length ? T('正在上网', 'online') : T('暂无设备', 'none yet'));
			this.paintSummary();

			/* 拓扑「路由器→设备」连接线文案：按实际接入类型（有线=桥内非无线口，WiFi=关联本机 AP） */
			const wf = online.filter(c => c.conn == 'wifi').length, wd = online.length - wf;
			this.s.lanBase = wf && wd ? T('有线 / WiFi', 'Wired / WiFi') : wf ? 'WiFi' : T('有线', 'Wired');
			this.paintLanLabel();
			/* 路由器→设备的延迟：分别 ping 一台在线有线客户端与一台在线 WiFi 客户端 */
			this.pingClients(online);

			/* 路由器状态卡：在线/有线/WiFi 用户数（有线+WiFi=总在线） */
			this.set('td-sys-n', online.length);
			this.set('td-sys-wired', wd);
			this.set('td-sys-wifi', wf);

			const box = this.$('td-devs');
			if (!box) return;

			const top = online.slice(0, 6);
			this.put(box, top.length ? top.map(c => {
				const [ sig ] = td.signal(c.signal);
				const sub = c.conn == 'wifi' ? `Wi‑Fi ${td.bandName(c.band)} · ${sig}` : td.connName(c) + (c.ip && c.ip != c.display ? ' · ' + c.ip : '');
				const rt = c.conn == 'wifi' && c.link
					? `${Math.round(c.link)} Mbps<div class="td-bar"><i style="width:${td.quality(c.signal)}%"></i></div>`
					: `${esc(c.conn == 'lan' ? T('局域网', 'LAN') : T('有线', 'Wired'))}<div class="td-bar"><i style="width:100%"></i></div>`;
				return `<div class="td-dev"><div class="td-av">${icon(c.kind)}</div><div class="nm"><b>${esc(c.display)}</b><small>${esc(sub)}</small></div><div class="rt" title="${esc(T('连接速率 · 信号强度', 'Link rate · signal'))}">${rt}</div></div>`;
			}).join('') + (online.length > 6 ? `<a class="td-more" href="${L.url('admin/clients')}">${esc(T(`还有 ${online.length - 6} 台设备`, `${online.length - 6} more`))}</a>` : '')
			: `<div class="td-empty-row">${esc(T('现在没有设备在线', 'No devices online'))}</div>`);
		});
	},

	paintSummary() {
		const info = this.s.info || {}, n = this.s.clients.length;
		const host = (this.s.board || {}).hostname || T('路由器', 'Router');
		/* 多WAN：有线断但中继在线时不再报"网络断开" */
		if ((!this.s.wan || !this.s.wan.up) && !(this.s.relay && this.s.relay.up)) {
			this.set('td-summary', T('上级网络没有响应，检查一下光猫或网线是否接好。', 'The upstream network is not responding. Check the modem and cables.'));
			return;
		}
		this.set('td-summary', td.ZH
			? `${host} 已平稳运行 ${td.duration(info.uptime)}，${n} 台设备在线。`
			: `${host} has been up for ${td.duration(info.uptime)} with ${n} device${n == 1 ? '' : 's'} online.`);
	},

	sample(devText, info) {
		const now = Date.now();
		const w = this.s.wan, r = this.s.relay || {};
		const nd = td.netdev(devText);
		/* Kernel flow offloading hands PPPoE downloads straight to the LAN, past the pppoe device's
		 * counter; the port underneath still sees every frame. So take the larger of the two. */
		const d = w && [ w.device, w.port ].map(n => nd[n]).filter(Boolean)
			.reduce((a, b) => a ? { rx: Math.max(a.rx, b.rx), tx: Math.max(a.tx, b.tx) } : b, null);
		/* 中继（wwan）侧：只看 STA 自己的 l3_device 计数器；不存在/未连接时记 0，曲线贴底 */
		const dr = (r.device && r.exists) ? nd[r.device] : null;

		if (info) this.s.info = info;

		if (d && this.s.last && now - this.s.last.t < 10000) {
			const dt = Math.max(0.5, (now - this.s.last.t) / 1000);
			const rx = Math.max(0, (d.rx - this.s.last.rx) / dt), tx = Math.max(0, (d.tx - this.s.last.tx) / dt);
			this.s.down.push(rx); this.s.down.shift();
			this.s.up.push(tx); this.s.up.shift();
			/* 每推入一个采样点，同步记录该点的真实时刻（横轴 HH:MM:SS 用） */
			this.s.ts.push(now); this.s.ts.shift();
			const [ dv, du ] = td.rate(rx, this.s.inBytes), [ uv, uu ] = td.rate(tx, this.s.inBytes);
			this.set('td-down', dv); this.set('td-down-u', du);
			this.set('td-up', uv); this.set('td-up-u', uu);
			/* 头部统计行：当前实时速率（与速率大字同值） */
			this.set('td-cur-up', `${uv} ${uu}`);
			this.set('td-cur-down', `${dv} ${du}`);
		}

		if (d) this.s.last = { t: now, rx: d.rx, tx: d.tx };

		/* 中继曲线采样：与有线同节奏；接口消失（切回有线）时清零并隐藏图例 */
		if (dr && this.s.lastR && now - this.s.lastR.t < 10000) {
			const dt = Math.max(0.5, (now - this.s.lastR.t) / 1000);
			this.s.rdown.push(Math.max(0, (dr.rx - this.s.lastR.rx) / dt)); this.s.rdown.shift();
			this.s.rup.push(Math.max(0, (dr.tx - this.s.lastR.tx) / dt)); this.s.rup.shift();
		}
		if (dr) this.s.lastR = { t: now, rx: dr.rx, tx: dr.tx };
		else { this.s.rdown.push(0); this.s.rdown.shift(); this.s.rup.push(0); this.s.rup.shift(); }

		const lg = document.getElementById('td-lg-relay');
		if (lg) lg.style.display = r.exists ? '' : 'none';

		this.drawChart();

		if (d) {
			this.set('td-boot', this.s.mode == 'side' ? td.bytes(d.rx) : `↓ ${td.bytes(d.rx)}  ↑ ${td.bytes(d.tx)}`);
			/* 头部统计行：累计流量 = 当前上行口（有线 wan + 中继 wwan）接口字节总量之和，与采样同数据源。
			 * 有线侧沿用 sample() 的口径（device 与 port 计数取大者，规避卸载分流漏计）；rx=下行、tx=上行。 */
			const sumRx = (d ? d.rx : 0) + (dr ? dr.rx : 0);
			const sumTx = (d ? d.tx : 0) + (dr ? dr.tx : 0);
			this.set('td-sum-up', td.bytes(sumTx));
			this.set('td-sum-down', td.bytes(sumRx));
		}

		this.paintRings();
	},

	/* ---------- 实时速率图表：纵轴刻度（自适应 1/2/5 取整）+ 横轴时间刻度 + 有线/中继双曲线 ---------- */
	drawChart() {
		const svg = this.$('td-chart');
		if (!svg) return;

		const down = this.s.down, up = this.s.up, rdown = this.s.rdown, rup = this.s.rup;
		const hasRelay = this.s.relay && this.s.relay.exists;
		const W = 600, H = 160, L = 46, R = 6, T_Pad = 10, B = 16;   // 留出刻度文字的边距（T_Pad=顶边距，勿用 T，避免遮蔽翻译函数）；绘图区加高让曲线占比更大
		const all = hasRelay ? down.concat(up, rdown, rup) : down.concat(up);
		/* 纵轴上限：数据峰值 ×1.15，再取整到 1/2/5×10^k 的"好看"刻度 */
		const rawMax = Math.max(1, ...all) * 1.15;
		const unitMax = td.rate(rawMax, this.s.inBytes);
		const pow = Math.pow(10, Math.max(0, String(Math.floor(+unitMax[0] || 1)).length - 1));
		const lead = +unitMax[0] / pow;
		const nice = (lead <= 1 ? 1 : lead <= 2 ? 2 : lead <= 5 ? 5 : 10) * pow * (unitMax[1] == 'bps' ? 1
			: unitMax[1] == 'Kbps' || unitMax[1] == 'KB/s' ? 1e3
			: unitMax[1] == 'Mbps' || unitMax[1] == 'MB/s' ? 1e6 : 1e9);
		const max = nice;
		const X = i => L + i * (W - L - R) / (N - 1);
		const Y = v => H - B - (Math.max(0, v) / max) * (H - T_Pad - B);
		const curve = (a, close) => {
			const p = a.map((v, i) => [ X(i), Y(v) ]);
			let s = `M${p[0]}`;
			for (let i = 0; i < p.length - 1; i++) {
				const p0 = p[i - 1] || p[i], p1 = p[i], p2 = p[i + 1], p3 = p[i + 2] || p2;
				s += `C${p1[0] + (p2[0] - p0[0]) / 6},${p1[1] + (p2[1] - p0[1]) / 6} ${p2[0] - (p3[0] - p1[0]) / 6},${p2[1] - (p3[1] - p1[1]) / 6} ${p2}`;
			}
			return close ? s + `L${X(N - 1)},${H - B}L${L},${H - B}Z` : s;
		};

		const g = id => svg.querySelector('#' + id);
		const setText = (grp, items) => {
			/* 刻度文字直接重建（数量固定，重建开销可忽略；注意 svg 命名空间） */
			grp.textContent = '';
			for (const [ x, y, txt, anchor ] of items) {
				const t = document.createElementNS('http://www.w3.org/2000/svg', 'text');
				t.setAttribute('x', x); t.setAttribute('y', y);
				t.setAttribute('text-anchor', anchor || 'end');
				t.textContent = txt;
				grp.appendChild(t);
			}
		};

		/* 纵轴：4 条水平网格线（25/50/75/100%），刻度标签颜色与有线曲线一致（accent） */
		const grid = g('td-chart-grid'), gy = g('td-chart-y');
		/* 纵轴刻度紧凑格式：沿用 td.rate 自适应 bps/Kbps/Mbps，只留单位首字母后缀（23.84M / 500K / 950），
		 * 数值最多两位小数并去掉多余的 0，避免小数位过长挤占绘图区。 */
		const SUF = { bps: '', 'Kbps': 'K', 'Mbps': 'M', 'Gbps': 'G', 'B/s': '', 'KB/s': 'K', 'MB/s': 'M', 'GB/s': 'G' };
		const yLabel = (v, u) => {
			const n = +v;
			/* ≥100 取整，其余最多两位小数；strip 掉尾部的 0（10.50→10.5、5.00→5） */
			const s = n >= 100 ? String(Math.round(n)) : String(Math.round(n * 100) / 100);
			return s + (SUF[u] || '');
		};
		if (grid) grid.textContent = '';
		const yItems = [];
		for (const f of [ 0.25, 0.5, 0.75, 1 ]) {
			const y = Y(max * f);
			if (grid) {
				const ln = document.createElementNS('http://www.w3.org/2000/svg', 'line');
				ln.setAttribute('x1', L); ln.setAttribute('x2', W - R);
				ln.setAttribute('y1', y); ln.setAttribute('y2', y);
				grid.appendChild(ln);
			}
			const [ nv, nu ] = td.rate(max * f, this.s.inBytes);
			yItems.push([ L - 4, y + 3, yLabel(nv, nu) ]);
		}
		/* 底线 + 0 刻度 */
		if (grid) {
			const ln = document.createElementNS('http://www.w3.org/2000/svg', 'line');
			ln.setAttribute('x1', L); ln.setAttribute('x2', W - R);
			ln.setAttribute('y1', H - B); ln.setAttribute('y2', H - B);
			grid.appendChild(ln);
		}
		yItems.push([ L - 4, H - B + 3, '0' ]);
		if (gy) setText(gy, yItems);

		/* 横轴：窗口首点/中点/尾点对应的真实时刻 HH:MM:SS（时刻来自采样时记录的 Date.now()） */
		const gx = g('td-chart-x');
		const hms = t => {
			const d = new Date(t);
			return [ d.getHours(), d.getMinutes(), d.getSeconds() ].map(x => String(x).padStart(2, '0')).join(':');
		};
		if (gx) setText(gx, [
			[ L, H - 4, hms(this.s.ts[0]), 'start' ],
			[ (L + W - R) / 2, H - 4, hms(this.s.ts[Math.floor((N - 1) / 2)]), 'middle' ],
			[ W - R, H - 4, hms(this.s.ts[N - 1]), 'end' ]
		]);

		const set = (id, d) => { const el = g(id); if (el) el.setAttribute('d', d); };
		set('td-chart-fill', curve(down, true));
		set('td-chart-wan', curve(down));
		set('td-chart-wan-up', curve(up));
		/* 中继未启用：曲线/填充全部压平且隐藏，只留有线 */
		[ 'td-chart-relay', 'td-chart-relay-up', 'td-chart-relay-fill' ].forEach(id => {
			const el = g(id);
			if (!el) return;
			el.style.display = hasRelay ? '' : 'none';
			if (hasRelay) el.setAttribute('d', id == 'td-chart-relay-fill' ? curve(rdown, true) : curve(id == 'td-chart-relay' ? rdown : rup));
		});
	},

	paintRings() {
		const setRing = (key, pct, text, label, cls) => {
			const c = this.$('td-ring-' + key);
			if (!c) return;
			c.style.strokeDashoffset = RING * (1 - Math.max(0, Math.min(100, pct || 0)) / 100);
			if (cls != null) c.setAttribute('class', 'fg ' + cls);
			this.set('td-ring-' + key + '-v', text);
			if (label) this.set('td-ring-' + key + '-l', label);
		};

		const info = this.s.info || {}, m = info.memory || {};
		if (this.s.cpuPct != null) setRing('cpu', this.s.cpuPct, Math.round(this.s.cpuPct) + '%');
		else if (info.load) setRing('cpu', Math.min(100, info.load[0] / 65536 * 50), (info.load[0] / 65536).toFixed(2));

		if (m.total) {
			const used = (m.total - (m.available || (m.free + (m.buffered || 0) + (m.cached || 0)))) / m.total * 100;
			setRing('mem', used, Math.round(used) + '%');
		}

		if (this.s.temp != null) {
			const t = this.s.temp;
			setRing('temp', t, Math.round(t) + '°C',
				T('温度', 'Temp') + ' · ' + (t < 70 ? T('正常', 'normal') : t < 85 ? T('偏高', 'warm') : T('过热', 'hot')),
				t < 85 ? 'warm' : 'hot');
		}
		else setRing('temp', 0, '—');
	},

	tick() {
		return Promise.all([ td.readFile('/proc/net/dev'), td.readFile('/proc/stat'), td.temperature() ]).then(([ dev, stat, temp ]) => {
			const c = td.cpuStat(stat);
			if (c && this.s.cpu && c.total > this.s.cpu.total)
				this.s.cpuPct = 100 * (1 - (c.idle - this.s.cpu.idle) / (c.total - this.s.cpu.total));
			if (c) this.s.cpu = c;
			if (temp != null) this.s.temp = temp;
			else if (this.s.temp == null) this.$('td-ring-temp')?.closest('.td-ring').remove();   // no usable sensor (VMs, some x86)
			this.sample(dev);
		});
	},

	slow() {
		return Promise.all([ td.sysinfo(), td.uplinks(), this.s.hasWifi ? td.wifiInfo() : this.s.wifi ]).then(([ info, up, wifi ]) => {
			this.s.info = info;
			this.s.wan = up && up.wan;
			this.s.relay = (up && up.relay) || { exists: false, up: false };
			this.greet();   // the hour, the date and the online state all change over a long session; it only writes what differs
			this.paintWifi(wifi);
			this.paintStatic();
			this.paintSys();   /* WAN 口可能重连换了物理口，MAC 随之刷新 */
			this.paintDisk();
			return Promise.all([ this.refreshClients(), ++this.ticks % 3 ? null : Promise.all([ this.refreshPorts(), this.paintApps(), this.pingGateway() ]) ]);
		});
	},

	pingGateway() {
		const w = this.s.wan, r = this.s.relay || {};
		/* 多WAN：延迟写入有线组（td-ping-wan）；单组沿用旧 id */
		const pid = this.s.relay && this.s.relay.exists ? 'td-ping-wan' : 'td-ping';
		if (!w || !w.up || !w.gw || !/^[0-9.]+$/.test(w.gw)) {
			this.set('td-lat', w && w.up ? T('已连接', 'Connected') : T('未连接', 'Offline'));
			return this.pingRelayGateway();   /* 有线断了也得继续探测中继网关延迟 */
		}
		/* a gateway that never answers ping (many ISP modems) is retried every few minutes, not every 30 s */
		if (this.s.miss >= 3 && this.ticks % 18) return this.pingRelayGateway();
		return L.resolveDefault(fs.exec('/bin/ping', [ '-c', '1', '-W', '1', w.gw ]), {}).then(r => {
			if (!this.s.wan || !this.s.wan.up || this.s.wan.gw != w.gw) return;   // the connection changed while we waited
			const m = String((r || {}).stdout || '').match(/time[=<]([\d.]+)/);
			const v = m ? (+m[1] < 1 ? '<1' : Math.round(+m[1])) + ' ms' : null;
			this.s.miss = v ? 0 : (this.s.miss || 0) + 1;
			this.set(pid, v || T('无响应', 'No reply'));
			this.set('td-lat', v ? T('延迟 ', 'Latency ') + v : T('已连接', 'Connected'));
		}).then(() => this.pingRelayGateway());
	},

	/* 中继网关延迟：对 wwan 的默认路由网关做一次 ping（与有线同一实现）。
	 * 拓扑「路由器→上级」链路与信息区中继组都显示这个值；拿不到网关/无响应时显示 —。 */
	pingRelayGateway() {
		const r = this.s.relay || {};
		if (!r.exists || !r.up || !r.gw || !/^[0-9.]+$/.test(r.gw)) {
			this.s.pingR = null;
			this.set('td-ping-relay', '—');
			return Promise.resolve();
		}
		/* 网关不应答（部分上级 AP/路由）时降频重试，与有线同节奏 */
		if (this.s.rmiss >= 3 && this.ticks % 18) return Promise.resolve();
		const gw = r.gw;
		return L.resolveDefault(fs.exec('/bin/ping', [ '-c', '1', '-W', '1', gw ]), {}).then(rr => {
			if ((this.s.relay || {}).gw != gw) return;   // 探测期间中继网关变了
			const m = String((rr || {}).stdout || '').match(/time[=<]([\d.]+)/);
			const v = m ? (+m[1] < 1 ? '<1' : Math.round(+m[1])) + ' ms' : null;
			this.s.pingR = v;
			this.s.rmiss = v ? 0 : (this.s.rmiss || 0) + 1;
			this.set('td-ping-relay', v || T('无响应', 'No reply'));
			/* 有线断、中继兜底在线时，「路由器→上级」链路文案显示中继延迟 */
			const w = this.s.wan;
			if (!(w && w.up)) this.set('td-lat', v ? T('延迟 ', 'Latency ') + v : T('已连接', 'Connected'));
		});
	},

	/* ---------- apps card: one procd query plus a config read per shown app, every 30 s; the DOM is touched only when something changed.
	 * Like the devices card it shows a few rows (apps with something to say first) and counts the rest. ---------- */

	paintApps() {
		const box = this.$('td-apps');
		if (!box) return Promise.resolve();
		return td.services().then(all => {
			const fn = s => APPS[s.name.toLowerCase()];
			const live = this.s.apps.map(p => [ p, td.service(all, p.path) ]).filter(([ , s ]) => s && s.running)
				.sort(([ , a ], [ , b ]) => !fn(a) - !fn(b));
			const top = live.slice(0, live.length > 5 ? 4 : 5), more = live.length - top.length;
			return Promise.all(top.map(([ p, s ]) => (fn(s) || (() => Promise.resolve({})))().then(x => [ p, x ]))).then(rows => {
				const html = rows.length ? rows.map(([ p, x ]) => `<div class="td-dev td-run"><div class="td-av">${icon(td.appIcon(p.path))}</div>
					<div class="nm"><a href="${L.url(p.path)}"><b>${esc(p.title)}</b></a><small>${esc([ T('运行中', 'Running'), x.sub ].filter(Boolean).join(' · '))}</small></div>
					${x.seg ? `<div class="td-seg" data-oc="${esc(x.seg)}"><button type="button" data-m="rule">${esc(T('按规则', 'Rule'))}</button><button type="button" data-m="global">${esc(T('全局', 'Global'))}</button><button type="button" data-m="direct">${esc(T('直连', 'Direct'))}</button></div>`
					: x.link ? `<a class="rt" href="${esc(x.link)}" target="_blank" rel="noopener">${esc(T('控制台', 'Console'))}${icon('arrow')}</a>`
					: x.rt ? `<div class="rt">${esc(x.rt)}</div>` : ''}</div>`).join('')
					+ (more ? `<a class="td-more" href="${L.url('admin/apps')}">${esc(T(`还有 ${more} 个在运行`, `${more} more running`))}</a>` : '')
					: `<div class="td-empty-row">${esc(T('没有正在运行的应用', 'No apps running'))}</div>`;
				if (box._html === html) return;
				this.put(box, html);
				box.querySelectorAll('[data-oc]').forEach(seg => this.ocSwitch(seg));
			});
		});
	},

	/* OpenClash's proxy mode, switched through its own switch_rule_mode call */
	ocSwitch(seg) {
		let mode = seg.dataset.oc;
		const mark = m => seg.querySelectorAll('button').forEach(b => td.press(b, b.dataset.m == m));
		mark(mode);
		seg.addEventListener('click', ev => {
			const b = ev.target.closest('button[data-m]');
			if (!b || b.dataset.m == mode) return;
			const prev = mode;
			mark(mode = b.dataset.m);
			request.get(L.url('admin/services/openclash/switch_rule_mode'), { query: { rule_mode: mode } })
				.then(r => { if (!r.ok) throw r; td.toast(T('已切换代理模式', 'Proxy mode switched')); })
				.catch(() => { mark(mode = prev); td.toast(T('切换失败', 'Switch failed')); });
		});
	},

	handleSave: null,
	handleSaveApply: null,
	handleReset: null
});
