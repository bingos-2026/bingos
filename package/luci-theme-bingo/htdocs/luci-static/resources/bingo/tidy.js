'use strict';
'require baseclass';
'require uci';
'require bingo.common as td';

/*
 * Plain status by default. Native LuCI status blocks (interfaces, Wi-Fi, overview) list every
 * field they know; this marks the engineering ones (MAC, BSSID, packet counts, MCS, noise, ...)
 * as .td-x and gives their section a "Details" button. Nothing is removed: one click shows all.
 * Labels are matched through LuCI's own translations, so it works in every language.
 * Runs in the browser only, after each re-render of #view; the router does no extra work.
 */

const T = td.T, icon = td.icon;
/* 频段口径跟 common.js 的 bandFull 一致（独立出现时带「频段」）；
 * 真实频率（如「信道 13 · 2.472 GHz」）里的 GHz 是单位，保留。 */
const BAND = {
	'2g': T('2.4G 频段', '2.4 GHz'), '5g': T('5G 频段', '5 GHz'),
	'6g': T('6G 频段', '6 GHz'), '60g': T('60G 频段', '60 GHz'),
};
let W;

function words(list) { return new Set(list.map(s => _(s))); }

function dict() {
	return W ??= {
		item: words([ 'MAC', 'MAC address', 'BSSID', 'Mode', 'RX', 'TX', 'Gateway', 'DNS', 'Expires', 'Device', 'Type',
		              'Tx-Power', 'Noise', 'Country', 'Prefix Delegated' ]),
		v6: words([ 'IPv6', 'IPv6-PD' ]),          // hidden only when the same list already has an IPv4 address
		v4: words([ 'IPv4', 'Address' ]),
		row: words([ 'Architecture', 'Target Platform', 'Kernel Version', 'Load Average', 'Buffered', 'Cached' ]),
		col: words([ 'MAC address', 'DUID' ]),
		host: words([ 'Host', 'Hostname' ]),
		fw: _('Firmware Version'),
		temp: words([ 'Temperature' ]),
		noise: new RegExp(`\\s*/\\s*${_('Noise')}\\s*$`)   // the "Signal / Noise" header
	};
}

/* Wrap the part of a direct text child that matches re (or its first group) in .td-x. */
function fold(el, re) {
	for (const n of el.childNodes) {
		const m = n.nodeType == 3 && re.exec(n.data);
		if (!m) continue;
		const part = m[1] ?? m[0];
		const mid = n.splitText(m.index + m[0].indexOf(part));
		mid.splitText(part.length);
		const s = E('span', { class: 'td-x' });
		mid.replaceWith(s);
		s.append(mid);
		return s;
	}
}

function hide(el) {
	el.classList.add('td-x');
	return el;
}

const shown = n => n.nodeType == 1 && n.matches('span.nowrap') && !n.classList.contains('td-x');

/* L.itemlist() output: <span.nowrap><strong>Label: </strong>value</span>, separated by " | " or <br>. */
function list(box, w) {
	const nodes = [ ...box.childNodes ];
	const items = nodes.filter(n => n.nodeType == 1 && n.matches('span.nowrap'));
	const label = e => e.firstChild?.nodeName == 'STRONG' ? e.firstChild.textContent.replace(/:\s*$/, '') : '';
	const has4 = items.some(e => w.v4.has(label(e)));

	items.forEach(e => {
		const l = label(e);
		const val = l ? e.textContent.trim().slice(l.length).replace(/^[:：]\s*/, '') : '';
		if (l && /^[-–—]$/.test(val)) hide(e);            /* 「关联数: -」这类空值不占行 */
		else if (w.item.has(l) || (has4 && w.v6.has(l))) hide(e);
		else if (l) fold(e, /\s+\([^()]*\)\s*$/);   // "149 (5.745 GHz)", "WPA2 PSK (CCMP)"
	});

	/* A separator goes with the item before it, and also when nothing visible follows. */
	let prev = null;
	nodes.forEach((n, i) => {
		if (items.includes(n)) return void (prev = n);
		if (!prev || (shown(prev) && nodes.slice(i + 1).some(shown))) return;
		if (n.nodeType == 3) { const s = E('span', { class: 'td-x' }); n.replaceWith(s); s.append(n); }
		else if (n.nodeType == 1) hide(n);
	});

	const badge = box.closest('.ifacebadge');
	if (badge && items.length && !items.some(shown)) hide(badge);
}

function scan(view) {
	const w = dict(), out = [];
	const mark = el => el && out.push(el);

	new Set([ ...view.querySelectorAll('span.nowrap') ].map(e => e.parentNode)).forEach(box => box.closest('.cbi-tooltip') || list(box, w));
	view.querySelectorAll('span.nowrap.td-x, .ifacebadge.td-x').forEach(mark);

	/* two-column status tables (overview): fold whole rows */
	view.querySelectorAll('.tr').forEach(tr => {
		const c = tr.children;
		if (c.length != 2) return;
		const k = c[0].textContent.trim();
		if (w.row.has(k)) mark(hide(tr));
		else if (k == w.fw) {
			/* 版本串形如「BingOS_WR_V202612142124 / LuCI …」时第二个 token 是斜杠，
			 * 旧正则把它当版本号留在外面 → 折叠后行尾悬空一个「/」。 */
			const v = c[1].textContent;
			mark(fold(c[1], /\s+\/[\s\S]*$/.test(v) ? /\s+\/[\s\S]*$/ : /^\S+\s+\S+(\s.+)$/s));
		}
	});

	/* ---- 状态页：温度去重、时长中文化、无线 radio 名换成人话 ---- */

	/* 温度串由提供方拼装，形如「CPU: 68.0°C, WiFi: 56°C 56°C」：
	 * 两个 Wi-Fi 温度既没标频段、又重复了一次。这里重排成「CPU 68℃ · Wi-Fi 56℃」。 */
	view.querySelectorAll('.tr').forEach(tr => {
		const c = tr.children;
		if (c.length != 2 || !w.temp.has(c[0].textContent.trim())) return;
		const v = c[1].textContent;
		const cpu = /CPU\s*[: ]\s*([\d.]+)\s*°C/i.exec(v);
		const rest = [...v.matchAll(/([\d.]+)\s*°C/g)].map(m => m[1]).slice(cpu ? 1 : 0);
		const uniq = [ ...new Set(rest) ];
		const parts = [];
		if (cpu) parts.push(`CPU ${cpu[1]}℃`);
		if (uniq.length) parts.push(`Wi-Fi ${uniq.join(' / ')}℃`);
		if (parts.length) c[1].textContent = parts.join(' · ');
		/* 最高温度 ≥75℃：值标橙 + 一句提示（色 + 文字双重编码，不只靠颜色） */
		const maxT = Math.max(0, ...parts.join(' ').match(/[\d.]+/g)?.map(Number) || []);
		if (maxT >= 75) {
			c[1].classList.add('td-hot');
			c[1].title = T('温度偏高：检查散热与摆放位置', 'Running hot — check airflow and placement');
		}
	});

	/* 中文环境下把「13h 3m 29s」「2d 4h」换成人话；英文环境不动 */
	if ((document.documentElement.lang || '').startsWith('zh')) {
		const human = t => t.replace(/(?:(\d+)\s*d\s*)?(?:(\d+)\s*h\s*)?(?:(\d+)\s*m\s*)?(\d+)\s*s\b/g,
			(m, d, h, mi, sec) => {
				const p = [];
				if (d && d != '0') p.push(`${d} 天`);      /* 0 天 / 0 小时不写出来 */
				if (h && h != '0') p.push(`${h} 小时`);
				if (mi && mi != '0') p.push(`${mi} 分`);
				if (!p.length) p.push(`${sec} 秒`);
				return p.join(' ');
			});
		/* 走文本节点：「已连接: 13h 2m 49s」这种时长挂在带子元素的 span 里，
		 * 按元素处理会漏掉，而整串重写又会冲掉已折叠的 .td-x 结构 */
		const walker = document.createTreeWalker(view, NodeFilter.SHOW_TEXT, {
			acceptNode: n => /\d\s*h\s*\d+\s*m/.test(n.data) && !n.parentElement.closest('script,style')
				? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_REJECT,
		});
		for (let n = walker.nextNode(); n; n = walker.nextNode()) n.data = human(n.data);
	}

	/* mtwifi 的 radio 段名（MT7981_1_1 / MT7981_1_2）对用户没有意义，按末位映射成频段 */
	view.querySelectorAll('.ifacebox-head > strong').forEach(el => {
		const m = /^MT\d+_\d+_(\d)$/.exec(el.textContent.trim());
		if (m) el.textContent = BAND[[ , '2g', '5g', '6g' ][+m[1]] || '2g'];
	});

	/* 区块标题与查找工具（网络卡片 / DHCP 租约 / 无线用途共用） */
	const titleOf = s => ((s.querySelector('h3,h2,legend') || {}).textContent || '').trim();
	const hasTitle = (s, list) => list.some(t => titleOf(s).startsWith(t));
	const secs = () => [ ...view.querySelectorAll('.cbi-section') ];
	const netSec = secs().find(s => hasTitle(s, [ ...words([ 'Network' ]) ]));

	if (netSec) {
		const body = netSec.querySelector(':scope > div') || netSec.lastElementChild;

		if (body) {
			const CONN = {
				dhcp: T('自动获取地址', 'Automatic (DHCP)'), static: T('静态 IP', 'Static IP'),
				pppoe: T('宽带拨号', 'PPPoE'), none: T('未配置', 'Not configured')
			};
			const title = n => /^wan$/i.test(n) ? 'WAN' : /^lan(\d+)$/i.test(n) ? 'LAN ' + n.replace(/^lan/i, '') : n.toUpperCase();
			const pretty = n => /^lan$/i.test(n) ? T('局域网', 'LAN')
				: /^guest$/i.test(n) ? T('访客网络', 'Guest')
					: /^iot/i.test(n) ? T('智能设备', 'IoT')
						: /^wan6$/i.test(n) ? 'IPv6' : n.toUpperCase();
			const dur = s => {
				s = Math.max(0, Math.floor(+s || 0));
				const d = Math.floor(s / 86400), h = Math.floor(s % 86400 / 3600), m = Math.floor(s % 3600 / 60);
				return [ d ? `${d} 天` : '', h ? `${h} 小时` : '', (m || (!d && !h)) ? `${m} 分` : '' ].filter(Boolean).join(' ');
			};
			const bytes = n => {
				n = +n || 0;
				if (n >= 1073741824) return (n / 1073741824).toFixed(1) + ' GiB';
				if (n >= 1048576) return (n / 1048576).toFixed(1) + ' MiB';
				if (n >= 1024) return (n / 1024).toFixed(0) + ' KiB';
				return n + ' B';
			};
			const pkts = n => {
				n = +n || 0;
				if (n >= 1e9) return (n / 1e9).toFixed(1) + ' G';
				if (n >= 1e6) return (n / 1e6).toFixed(1) + ' M';
				if (n >= 1e3) return (n / 1e3).toFixed(1) + ' K';
				return String(n);
			};
			const rate = sp => {
				if (!sp) return '';
				const m = /^(\d+)\s*([MHG]?)[FH]?$/i.exec(String(sp).trim());
				if (!m) return String(sp);
				const n = m[1] + ' Mbps';
				const dup = /F$/i.test(sp) ? T('全双工', 'full duplex') : /H$/i.test(sp) ? T('半双工', 'half duplex') : '';
				return dup ? `${n} ${dup}` : n;
			};
			/* hover 详情：接口给 IP、端口给速率，再补收发字节数 + 数据包数（原「端口状态」区块的详细统计并入此处） */
			const tip = (addr, p) => {
				const l = [];
				if (addr) l.push(addr);
				if (p) {
					if (p.speed) l.push(rate(p.speed));
					if (p.carrier) {
						l.push(`${T('收包', 'RX')} ${bytes(p.rx)}${p.rxp != null ? ' · ' + pkts(p.rxp) + ' ' + T('包', 'pkts') : ''}`);
						l.push(`${T('发包', 'TX')} ${bytes(p.tx)}${p.txp != null ? ' · ' + pkts(p.txp) + ' ' + T('包', 'pkts') : ''}`);
					}
				}
				return l.filter(Boolean).join('\n');
			};

			const rowEl = o => E('div', { class: 'td-net-row' + (o.up ? ' up' : ' off') + ' open', 'data-k': o.key || '', 'title': o.tip || '' }, [
				E('i', { class: 'td-led' }),
				E('div', {}, [
					E('dt', {}, [ o.name, o.tag ? E('em', {}, [ o.tag ]) : '' ]),
					E('dd', {}, [ o.detail ])
				]),
				E('span', { class: 'td-io' }, [ o.io || '' ])
			]);
			const tileEl = p => E('button', {
				type: 'button', class: 'td-porttile' + (p.carrier ? ' up' : ' off'),
				'data-k': p.name, 'aria-expanded': 'true',
				title: tip('', p) || (p.carrier ? T('已连接', 'Connected') : T('未接网线', 'Unplugged'))
			}, [
				E('img', { src: `/luci-static/resources/icons/port_${p.carrier ? 'up' : 'down'}.svg`, alt: '' }),
				E('span', {}, [ p.title ]),
				E('i', { class: 'td-led' })
			]);

			const paint = (ifs, ports) => {
				if (!body.isConnected) return;
				const portOf = i => ports.find(p => p.name == (i.l3_device || i.device) || p.name == i.device);
				const isLan = i => /^br-/.test(i.l3_device || i.device || '') || /^(lan|guest|iot)/i.test(i.interface);
				const wan = ifs.filter(i => i.interface != 'loopback' && !isLan(i));
				const lan = ifs.filter(isLan);
				const wanPorts = ports.filter(p => p.role == 'wan' || /^wan/i.test(p.name));
				const lanPorts = ports.filter(p => (p.role == 'lan' || /^lan\d+/i.test(p.name)) && p.role != 'wan');
				const ifaceRow = i => {
					const p = portOf(i);
					return {
						key: p ? p.name : '', name: pretty(i.interface), up: !!i.up,
						tag: p && p.speed ? rate(p.speed) : '',
						detail: [ i.up ? T('已连接', 'Connected') : T('未连接', 'Disconnected'),
							CONN[i.proto] || i.proto, (i.addr || [])[0] || '',
							i.up && i.uptime ? dur(i.uptime) : '' ].filter(Boolean).join(' · '),
						io: p && p.carrier && (p.rx || p.tx) ? `▲ ${bytes(p.rx)} ▼ ${bytes(p.tx)}` : '',
						tip: tip((i.addr || [])[0], p)
					};
				};
				const portRow = p => ({
					key: p.name, name: p.title, up: p.carrier,
					tag: p.speed ? rate(p.speed) : '',
					detail: p.carrier ? T('已连接', 'Connected') : T('未接网线', 'Unplugged'),
					io: p.carrier && (p.rx || p.tx) ? `▲ ${bytes(p.rx)} ▼ ${bytes(p.tx)}` : '',
					tip: tip('', p)
				});

				const table = body.querySelector('.table');
				const num = table ? (table.textContent.replace(/\s+/g, ' ').match(/(\d+)\s*\/\s*[\d.]+\s*[KMG]?/) || [])[0] : '';
				/* 概览卡片的「当前连接数」要用它，页面顶部那块在下面才建，所以先存到共享对象 */
				W.conns = (String(num).match(/^\d+/) || [])[0] || '';
				if (table) table.remove();
				const upstream = body.querySelector('.network-status-table');
				if (upstream) upstream.remove();
				const old = body.querySelector('.td-net');
				if (old) old.remove();

				const allTiles = [ ...wanPorts, ...lanPorts ];
				const wrap = E('div', { class: 'td-net' }, []);
				if (allTiles.length) {
					wrap.appendChild(E('div', { class: 'td-net-legend' }, [
						E('i', { class: 'td-led ok' }), E('span', {}, [ T('已连接', 'Connected') ]),
						E('i', { class: 'td-led' }), E('span', {}, [ T('未连接', 'Not connected') ])
					]));
					wrap.appendChild(E('div', { class: 'td-portstrip' }, allTiles.map(tileEl)));
				}

				const wanRows = wan.length ? wan.map(ifaceRow) : wanPorts.map(portRow);
				const lanRows = lan.map(ifaceRow).concat(lanPorts.map(portRow));
				const rowsHost = E('div', { class: 'td-net-rows' }, []);
				[ [ 'wan', wanRows ], [ 'lan', lanRows ] ].forEach(([ k, list ], idx) => {
					if (!list.length) return;
					rowsHost.appendChild(E('h4', { class: 'td-net-h' }, [ k == 'wan' ? T('互联网', 'Internet') : T('局域网', 'LAN') ]));
					list.forEach(r => rowsHost.appendChild(rowEl(r)));
				});
				wrap.appendChild(rowsHost);
				if (num) wrap.appendChild(E('p', { class: 'td-net-foot' }, [ T('活动连接 ', 'Connections ') + num ]));

				/* 点端口图标：展开/收起对应接口的详情行 */
				wrap.addEventListener('click', ev => {
					const b = ev.target.closest('.td-porttile');
					if (!b) return;
					const k = b.getAttribute('data-k');
					const rows = [ ...rowsHost.querySelectorAll(`.td-net-row[data-k="${k}"]`) ];
					const open = b.getAttribute('aria-expanded') !== 'false';
					b.setAttribute('aria-expanded', open ? 'false' : 'true');
					rows.forEach(r => r.classList.toggle('open', !open));
				});

				body.appendChild(wrap);
			};

			/* 面板口清单：luci.getBuiltinEthernetPorts（nexus 已把端口块改用它，ACL 也按它收敛）
			 * → DOM 兜底；每个口再问 network.device status 拿插线/速率/双工/收发 */
			const listPorts = () => {
				const domNames = [ ...view.querySelectorAll('.ifacebox') ]
					.map(b => ((b.querySelector('.ifacebox-head') || {}).textContent || '').trim().split(/\s+/)[0])
					.filter(n => /^(lan\d+|wan)$/i.test(n));
				const builtin = L.rpc.declare({ object: 'luci', method: 'getBuiltinEthernetPorts' });
				return L.resolveDefault(builtin(), {}).then(r => {
					const list = ((r && r.result) || [])
						.map(p => ({ name: p.device, role: p.role }))
						.filter(p => p.name && /^(lan\d+|wan)$/i.test(p.name));
					const use = list.length ? list : domNames.map(n => ({ name: n, role: /^wan/i.test(n) ? 'wan' : 'lan' }));
					if (!use.length) return [];
					const st = L.rpc.declare({ object: 'network.device', method: 'status', params: [ 'name' ] });
					return Promise.all(use.map(p => L.resolveDefault(st(p.name), {}).then(s => ({
						name: p.name, role: p.role, title: title(p.name),
						carrier: !!s.carrier, speed: s.speed || '',
						rx: (s.statistics || {}).rx_bytes, tx: (s.statistics || {}).tx_bytes,
						rxp: (s.statistics || {}).rx_packets, txp: (s.statistics || {}).tx_packets
						}))));
				});
			};

			const call = L.rpc.declare({ object: 'network.interface', method: 'dump' });
			Promise.all([ L.resolveDefault(call(), {}), listPorts() ]).then(([ r, ports ]) => {
				paint((r.interface || []).map(i => ({
					interface: i.interface, up: i.up, proto: i.proto,
					device: i.device, l3_device: i.l3_device,
					addr: (i['ipv4-address'] || []).map(a => `${a.address}/${a.mask}`),
					uptime: i.uptime
				})), ports || []);
			});
		}
	}

	/* 已分配的 DHCP 租约：设备页有完整列表，状态页不再重复 */
	secs().filter(s => /租约|Lease/i.test(titleOf(s))).forEach(s => s.remove());
	/* 独立「端口状态」区块已并入「网络详情」（端口图标条 + 详情行 + hover 统计），原区块删除 */
	secs().filter(s => /端口状态|Port status/i.test(titleOf(s))).forEach(s => s.remove());

	/* ---- 每个无线接口用小字标注用途：家庭用户看的是「这条 Wi-Fi 干什么用的」 ---- */
	{
		const wifiSec = secs().find(s => hasTitle(s, [ ...words([ 'Wireless' ]) ]));
		if (wifiSec) {
			/* 优先按 uci 里的段名认（用户改了 SSID 也能认对），读不到就按命名兜底 */
			const guest = new Set(), iot = new Set();
			try {
				[ 'wifi_guest2g', 'wifi_guest5g' ].forEach(k => { const v = uci.get('wireless', k, 'ssid'); if (v) guest.add(v); });
				[ 'wifi_iot', 'wifi_iot2g' ].forEach(k => { const v = uci.get('wireless', k, 'ssid'); if (v) iot.add(v); });
			} catch (e) { /* 状态页没有 uci 读权限时走命名兜底 */ }

			wifiSec.querySelectorAll('.ifacebadge').forEach(badge => {
				if (badge.querySelector('.td-iface-use')) return;
				/* 从「SSID: xxx」那一行取名字；整段 textContent 会连后面的「模式:」一起吃进来 */
				let ssid = '';
				badge.querySelectorAll('span.nowrap').forEach(sp => {
					const k = sp.querySelector('strong');
					if (k && /^SSID\b/i.test(k.textContent.trim())) ssid = sp.textContent.replace(k.textContent, '').trim();
				});
				const use = (guest.has(ssid) || /guest|访客/i.test(ssid))
					? T('访客网络 · 与家里网络隔离', 'Guest network · isolated')
					: (iot.has(ssid) || /iot|智能/i.test(ssid))
						? T('智能设备专用', 'IoT devices only')
						: T('主 Wi-Fi · 自家设备连接', 'Main Wi-Fi · your devices');
				/* 挂到内容列里、跟在「关联数」后面一行，别当 badge 的第二个 flex 子项——
				 * 那样会挤到右边把 SSID 和小字一起截断（375 实测） */
				const holder = badge.querySelector(':scope > span') || badge;
				holder.appendChild(E('span', { class: 'td-iface-use' }, [ use ]));
			});
		}
	}

	/* ---- 状态页重构（参考竞品「接口状态」）：设备概览三数 + 接口逐个详情 ----
	 * 概览数据全部来自页面已有区块（CPU 行 / 内存进度条）+ 在线设备数（td.clients）；
	 * 接口详情：network.interface dump（联网方式/IP/连接时间）+ network.device status（速率/双工/收发）。 */
	{
		const ovwHost = view;
		const statOf = (re) => {
			const row = [ ...view.querySelectorAll('.tr') ].find(tr => tr.children.length == 2 && re.test(tr.children[0].textContent.trim()));
			return row ? row.children[1].textContent.trim() : '';
		};
		const cpuTxt = statOf(/CPU\s*使用率|CPU usage/i);
		const pb = view.querySelector('.cbi-progressbar[title]');
		const memUsed = pb ? parseInt((/\((\d+)%\)/.exec(pb.getAttribute('title')) || [])[1], 10) : NaN;
		const upTxt = statOf(/已运行时长|Uptime/i);

		const buildOvw = online => {
			if (!ovwHost.isConnected || view.querySelector('#td-ovw')) return;
			const cell = (num, label, cls) => E('div', { class: 'td-ovw-i' + (cls ? ' ' + cls : '') }, [
				E('b', {}, [ num ]), E('span', {}, [ label ])
			]);
			view.insertBefore(
				E('div', { class: 'td-ovw', id: 'td-ovw' }, [
					cell(cpuTxt || '—', T('CPU 使用率', 'CPU')),
					cell(isNaN(memUsed) ? '—' : (100 - memUsed) + '%', T('剩余内存', 'Free memory')),
					cell(W.conns || '—', T('当前连接数', 'Connections')),
					cell(online == null ? '—' : String(online), T('在线设备', 'Online'))
				]),
				view.firstChild
			);

			/* 设备 MAC：从 br-lan 的 device status 取（主线 ACL 允许）；拿不到就不加这一行 */
			const devStatus = L.rpc.declare({ object: 'network.device', method: 'status', params: [ 'name' ] });
			L.resolveDefault(devStatus('br-lan'), {}).then(d => {
				const mac = d && d.macaddr;
				const sys = [ ...view.querySelectorAll('.cbi-section') ]
					.find(s => /^(系统|System)/.test((((s.querySelector('h3,h2') || {}).textContent) || '').trim()));
				const table = sys && sys.querySelector('.table');
				if (!mac || !table || table.querySelector('.td-mac-row')) return;
				table.appendChild(E('tr', { class: 'tr td-mac-row' }, [
					E('td', { class: 'td left', width: '33%' }, [ T('设备 MAC', 'MAC address') ]),
					E('td', { class: 'td left' }, [ mac ])
				]));
			});
			if (upTxt) view.querySelector('#td-ovw').setAttribute('title', T('已运行 ', 'Up ') + upTxt);
		};

		/* 在线设备数：clients() 需要接口/租约数据，失败就不显示数字 */
		L.resolveDefault(Promise.resolve().then(() => td.clients()), null).then(list => buildOvw(list ? list.length : null))
			.catch(() => buildOvw(null));
		buildOvw(null);
	}

		/* device tables (clients, leases): MAC / DUID columns, host suffixes and addresses, Wi-Fi rate details, noise.
	 * Tables without a host column (neighbours, device config) are about those addresses, so they stay. */
	const named = new Set([ ...view.querySelectorAll('.th') ].filter(th => w.host.has(th.textContent.trim())).map(th => th.closest('.table')));
	view.querySelectorAll('.th').forEach(th => named.has(th.closest('.table')) && w.col.has(th.textContent.trim()) ? mark(hide(th)) : mark(fold(th, w.noise)));
	view.querySelectorAll('.td[data-title]').forEach(c => {
		const t = c.getAttribute('data-title');
		if (w.col.has(t)) return named.has(c.closest('.table')) && mark(hide(c));
		if (w.noise.test(t)) c.setAttribute('data-title', t.replace(w.noise, ''));   // label of the phone layout
		if (!w.host.has(t)) return;
		c.querySelectorAll('.hide-xs').forEach(e => mark(hide(e)));
		mark(fold(c, /\s+\([^()]*\)\s*$/));
		mark(fold(c, /^[^\s.:]*[a-z][^\s.:]*(\.[a-z][\w.-]*)/i));   // "Pixel.lan" -> "Pixel"; IPs stay
	});
	view.querySelectorAll('.assoclist .td > span:not(.ifacebadge) > span').forEach(s => mark(fold(s, /,\s.*$/s)));
	view.querySelectorAll('[data-noise] > span').forEach(s => mark(fold(s, /\/-?\d+/)));
	view.querySelectorAll('.assoclist .ifacebadge[data-ssid]').forEach(mark);

	/* an empty secondary device table (e.g. no DHCPv6 leases) folds away with its title */
	view.querySelectorAll('.table .placeholder').forEach(p => {
		const t = p.closest('.table'), h = t.previousElementSibling;
		if (named.has(t) && h?.matches('h3') && h != head(t)[1]) { mark(hide(t)); hide(h); }
	});

	/* radio rows on the Wi-Fi page: "5 GHz" instead of the chipset name */
	view.querySelectorAll('[data-sid] [data-name=_stat] big > strong').forEach(s => {
		if (s.querySelector('.td-y')) return;
		const b = BAND[uci.get('wireless', s.closest('[data-sid]').getAttribute('data-sid'), 'band')];
		if (!b) return;
		s.replaceChildren(E('span', { class: 'td-x' }, s.textContent), E('span', { class: 'td-y' }, b));
		mark(s);
	});

	/* long section help (DHCP, firewall, ...) folds behind "说明" instead of a wall of text above the form */
	view.querySelectorAll('.cbi-section-descr').forEach(d => {
		if (d.parentNode.matches('details') || d.textContent.trim().length <= 160) return;
		const box = E('details', { class: 'td-desc' }, E('summary', {}, [ T('说明', 'Help'), td.html(icon('chev')) ]));
		d.replaceWith(box);
		box.append(d);
	});

	out.forEach(arm);
}

/* The section an element belongs to, and the heading that carries its Details button. */
function head(el) {
	let sec = el.closest('.cbi-section');
	if (sec)
		return [ sec, sec.querySelector(':scope > h3') ?? sec.querySelector('h3') ];
	sec = el.closest('table');
	return [ sec, sec?.previousElementSibling?.matches('h3') ? sec.previousElementSibling : null ];
}

function arm(el) {
	const [ sec, h ] = head(el);
	if (!h) return;

	sec.classList.add('td-sec');
	if (h.querySelector('.td-detail')) return;

	const btn = E('button', { type: 'button', class: 'td-detail' });
	const paint = open => {
		btn.setAttribute('aria-expanded', open);
		btn.innerHTML = `${T(open ? '收起' : '详情', open ? 'Less' : 'Details')}${icon('chev')}`;
	};
	btn.addEventListener('click', () => paint(flip(sec)));
	paint(sec.classList.contains('td-open'));
	h.classList.add('td-sec-h');
	h.append(btn);
}

/* Open or close a section. Opening: the box eases to its new height while the details fade in.
 * Closing mirrors it: the details fade out first, then the box settles, so nothing jumps at the end.
 * Returns the new state. */
function flip(sec) {
	sec._end?.();
	const open = !sec.classList.contains('td-open'), ms = td.motion('base');
	if (!ms) return sec.classList.toggle('td-open', open);

	let timer, anim;
	const end = sec._end = () => {
		sec._end = null;
		clearTimeout(timer);
		anim?.cancel();
		sec.style.overflow = '';
		sec.classList.remove('td-showing', 'td-hiding');
		sec.classList.toggle('td-open', open);
	};
	/* Cells that stay, and whatever sits below the tables, glide from where they were instead of jumping
	 * when the lines and columns around them come or go. A cell is anchored where its content sits:
	 * left, and middle in a table row or top when stacked on phones. */
	const settle = () => {
		const easing = getComputedStyle(sec).getPropertyValue('--ease').trim(), from = sec.offsetHeight;
		const rows = [ ...sec.querySelectorAll('.th,.td'), ...[ ...sec.children ].filter(c => !c.querySelector('.td')) ];
		const at = r => { const b = r.getBoundingClientRect(); return b.height ? [ b.left, b.top + (getComputedStyle(r).display == 'table-cell' ? b.height / 2 : 0) ] : null };
		const was = rows.map(at);
		sec.classList.remove('td-hiding');
		sec.classList.toggle('td-open', open);
		sec.classList.add('td-showing');
		anim = sec.animate({ height: [ `${from}px`, `${sec.offsetHeight}px` ] }, { duration: ms, fill: 'forwards', easing });
		if (getComputedStyle(sec).display != 'table') sec.style.overflow = 'hidden';   // a table only ever shrinks: its rows ease shorter
		rows.forEach((r, i) => {
			const now = at(r), dx = was[i] && now && was[i][0] - now[0], dy = was[i] && now && was[i][1] - now[1];
			if (Math.abs(dx) + Math.abs(dy) > 1) r.animate({ transform: [ `translate(${dx}px,${dy}px)`, 'none' ] }, { duration: ms, easing });
		});
		timer = setTimeout(end, ms);
	};

	if (open) settle();
	else { sec.classList.add('td-hiding'); timer = setTimeout(settle, td.motion('fast')); }
	return open;
}

return baseclass.extend({
	__init__() {
		const view = document.getElementById('view');
		/* the theme's own pages are already plain; the home page repaints every 2 s and need not be rescanned */
		if (!view || /^admin-(home|clients|apps|system-appearance)$/.test(document.body.dataset.page || '')) return;
		let queued = false;
		const run = () => { queued = false; scan(view); };
		new MutationObserver(() => queued || (queued = true, requestAnimationFrame(run)))
			.observe(view, { childList: true, subtree: true });
		run();
	}
});
