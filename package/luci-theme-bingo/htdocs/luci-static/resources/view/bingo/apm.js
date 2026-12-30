'use strict';
'require view';
'require ui';
'require rpc';
'require poll';
'require bingo.common as td';

/* AP 管理页 —— Wi-Fi 组首个子页（WAC 线专属，55f/WiFi 组改造）。
 * AC 集中管理所有被管 AP 的 Wi-Fi：台账（wacd.aps，含 per_ap 覆盖计数）+ 单 AP 配置弹层
 * （射频/SSID 走 wacd.per_ap 覆盖、管理 IP 走 wacd.adopt payload.lan）。
 * 页面读 wacd ubus 对象走 rpcd，授权靠 package/wacd/files/usr/share/rpcd/acl.d/wacd.json（57f）。
 * adopt/check/selfheal 均为异步：ubus 立即回执，落地结果看台账刷新与 logread（config 慢命令 150s 窗）。
 * 心得：改 Wi-Fi 后等 ≥15s 再刷新台账；mtwifi 下发生效链见 wr3000k-v2-wifi-debug。 */

const T = td.T, esc = td.esc;

const callStatus = rpc.declare({ object: 'wacd', method: 'status', expect: { '': {} } });
const callAps    = rpc.declare({ object: 'wacd', method: 'aps', expect: { '': {} } });
/* 58d：check/selfheal 已撤出 UI——wacd 周期自动化接管，页面不再直调 */
const callAdopt  = rpc.declare({ object: 'wacd', method: 'adopt', params: ['sn', 'payload'], expect: { '': {} } });
/* 58q9：改名/重启/复位（reboot=整机重启；reset=解除纳管+无线恢复出厂+重启，agent 语义） */
const callRename = rpc.declare({ object: 'wacd', method: 'rename', params: ['sn', 'name'], expect: { '': {} } });
const callSend   = rpc.declare({ object: 'wacd', method: 'send', params: ['sn', 'payload', 'cmd'], expect: { '': {} } });
/* P1：单 AP 覆盖管理（overrides 为 JSON 字符串；rpc 传对象时 wacd 侧两形态兼容） */
const callPerAp  = rpc.declare({ object: 'wacd', method: 'per_ap', params: ['sn', 'op', 'overrides'], expect: { '': {} } });

/* drift → 展示文案 */
function driftLabel(d) {
	switch (d) {
		case 'clean':      return T('正常', 'clean');
		case 'drift':      return T('已漂移', 'drift');
		case 'no_expected': return T('无基线', 'no_expected');
		case 'unknown':    return T('未知', 'unknown');
		default:           return d || T('--', '--');
	}
}
function driftClass(d) {
	return d == 'clean' ? 'td-ok' : (d == 'drift' ? 'td-warn' : 'td-mute');
}
function fmtUp(s) {
	if (!s || s < 60) return T('--', '--');
	const d = Math.floor(s / 86400), h = Math.floor(s % 86400 / 3600), m = Math.floor(s % 3600 / 60);
	return (d ? d + T('天', 'd') + ' ' : '') + (h ? h + T('小时', 'h') + ' ' : '') + m + T('分钟', 'min');
}

return view.extend({
	load() {
		return Promise.all([
			L.resolveDefault(callStatus(), {}),
			L.resolveDefault(callAps(), {})
		]).then(([st, ap]) => ({ st: st, ap: ap }));
	},

	render(data) {
		this._rows = {};
		const st = data.st || {}, list = (data.ap && data.ap.aps) || [];

		/* —— 顶部卡（58k 定案：去掉 AP 数量卡片，说明文案并入主卡标题下） —— */
		const head = E('div', { 'class': 'card td-card td-tablecard' }, [
			E('h2', {}, T('AP 管理', 'AP Manager')),
			E('p', { 'class': 'td-dim' }, T('这里可以看到所有路由器/AP 的在线状态。点「配置」可以直接修改它的 Wi-Fi 射频和上网参数，改完点「保存并下发」就会自动应用到设备上，无需到设备旁边操作。', 'See all APs here. Tap Configure to change Wi-Fi radio and network settings, then Dispatch to apply remotely.'))
		]);

		/* —— 工具条（58d 定案：漂移检查/自愈为 WAC↔WAP 内部自动机制，不暴露按钮） —— */
		/* 58q9：重启/复位（作用于勾选 AP 的批量操作）在刷新之前；58q7：统一分页 */
		this.pager = td.makePager({ onChange: () => this.paint() });
		const btnReboot = E('button', { 'class': 'btn cbi-button', click: ui.createHandlerFn(this, 'batchOp', ['reboot']) }, T('重启', 'Reboot'));
		const btnReset  = E('button', { 'class': 'btn cbi-button-negative', click: ui.createHandlerFn(this, 'batchOp', ['reset']) }, T('复位', 'Reset'));
		const btnRef    = E('button', { 'class': 'btn cbi-button', click: ui.createHandlerFn(this, 'refresh') }, T('刷新', 'Refresh'));
		const toolbar = E('div', { 'class': 'card td-toolbar' }, [ btnReboot, btnReset, btnRef ]);

		/* —— AP 表格（58b 定稿列 + 58g 去掉 SSID 列 + 58h 勾选列；58q8 结构对齐 DHCP 列表页：td-tablecard 卡内 td-pager 右下角 + td-empty-row 空态） —— */
		const tbody = E('tbody', { id: 'apm-tbody' });
		this._sel = {};
		const self = this;
		const selAll = E('input', { type: 'checkbox', id: 'apm-sel-all', change: function() {
			const on = this.checked;
			/* 58q9：本机行 checkbox disabled，全选跳过 */
			tbody.querySelectorAll('input[type=checkbox].apm-sel:not(:disabled)').forEach(cb => {
				cb.checked = on;
				self._sel[cb.dataset.sn] = on;
			});
		} });
		const table = E('table', { 'class': 'table apm-table' }, [
			E('thead', {}, E('tr', {}, [
				E('th', { 'class': 'apm-sel-col' }, selAll),
				E('th', { 'class': 'apm-idx-col' }, '#'),
				E('th', {}, T('名称', 'Name')),
				E('th', {}, T('用户数', 'Users')),
				E('th', {}, T('IP', 'IP')),
				E('th', {}, T('MAC', 'MAC')),
				E('th', {}, T('状态', 'State')),
				E('th', {}, T('型号', 'Model')),
				E('th', {}, T('上线时间', 'Since')),
				E('th', {}, T('运行时间', 'Uptime')),
				E('th', {}, T('操作', 'Action'))
			])),
			tbody
		]);
		// 58f：表格并入 AP 管理主卡（去掉独立「AP 列表」卡）
		// 58i：外层横向滚动容器+表格 width:100%——默认铺满整页，列多时容器滚动
		const tableWrap = E('div', { 'class': 'apm-wrap' }, [ table ]);
		const emptyRow = E('p', { 'class': 'td-empty-row', id: 'apm-empty', hidden: 'hidden' },
			T('暂无被管 AP：请确认 AP 已上电并接入本机 LAN。', 'No managed APs yet.'));
		const pagerEl = E('div', { 'class': 'td-pager', id: 'apm-pager' });
		head.appendChild(tableWrap);
		head.appendChild(emptyRow);
		head.appendChild(pagerEl);

		// 58o：本机条目恒置顶（ubus aps 顺序不保证，WAC 自身永远第一行）
		this._list = [...list].sort((a, b) => (b.self ? 1 : 0) - (a.self ? 1 : 0));
		this._tbody = tbody;
		this._pagerEl = pagerEl;
		this._emptyEl = emptyRow;
		this.pager.bindPager(pagerEl);
		this.paint();

		/* r177：台账 30s 轮询自刷——此前仅手动刷新（整页 reload），页面打开后行数据冻结，
		 * AP 重刷/换 IP 后列表长期显示旧信息（20261228 真机实锤）。paint 原地重绘，勾选态按 _sel 回填 */
		/* 修复 QA BUG-002：本固件 Poll.add(fn, interval) 回调在前——原写法 poll.add(30, fn)
		 * 把 30 当回调，抛 TypeError: Invalid argument to LuCI.poll.add()，页面渲染中断 */
		poll.add(() => L.resolveDefault(callAps(), {}).then(ap => {
			this._list = [...((ap && ap.aps) || [])].sort((a, b) => (b.self ? 1 : 0) - (a.self ? 1 : 0));
			this.paint();
		}, 30));
		poll.start();

		/* —— 配置弹层挂载点 —— */
		const modalHost = E('div', { id: 'apm-modal-host' });

		return E('div', { 'class': 'bingo-page' }, [ head, toolbar, modalHost ]);
	},

	/* 58q7：分页渲染——slice 当前页行，翻页/改每页条数重建 tbody（58q8 空态同 DHCP 页：td-empty-row 段 hidden 切换） */
	paint() {
		const tbody = this._tbody;
		tbody.innerHTML = '';
		const r = this.pager.slice(this._list);
		if (r.view.length)
			r.view.forEach((a, i) => tbody.appendChild(this.row(a, r.start + i + 1)));
		/* r177：轮询重绘后回填勾选态（_sel 以 sn 记账，不受行重建影响） */
		tbody.querySelectorAll('input.apm-sel[data-sn]').forEach(el => { el.checked = !!this._sel[el.dataset.sn]; });
		this._emptyEl.hidden = r.total > 0;
		this.pager.render(this._pagerEl, r);
	},

	row(a, idx) {
		const self = this;
		const tr = E('tr', { 'data-sn': a.sn });
		/* 58h：勾选列（58q9：本机默认置灰不可选，批量操作只作用于勾选的远端 AP） */
		const sel = E('input', { type: 'checkbox', 'class': 'apm-sel', 'data-sn': a.sn, change: function() {
			self._sel[a.sn] = this.checked;
		} });
		if (a.self) sel.disabled = true;
		tr.appendChild(E('td', { 'class': 'apm-sel-col' }, sel));
		/* 58q9：序号列（跨页连续：全局行号） */
		tr.appendChild(E('td', { 'class': 'apm-idx-col td-mute' }, String(idx)));
		/* 58q9：名称可修改——名称文本 + ✎ 改名按钮（wacd.rename 别名持久化） */
		/* P1：per-AP 覆盖徽标——有单独设置项的 AP 名称旁标「差异 N」（aps.per_ap 计数） */
		const nameChildren = [
			E('span', {}, a.name || a.sn || '--'),
			E('button', {
				'class': 'btn small apm-rename', 'style': 'margin-left:6px;padding:0 6px',
				title: T('修改名称', 'Rename'),
				click: ui.createHandlerFn(self, 'openRename', [a.sn, a.name || ''])
			}, '✎')
		];
		if (a.per_ap && a.per_ap > 0)
			nameChildren.push(E('span', { 'class': 'td-tag', 'style': 'margin-left:6px', title: T('该 AP 有单独设置的配置项', 'This AP has per-AP overrides') },
				T('差异', 'Diff') + ' ' + a.per_ap));
		const nameTd = E('td', { title: a.sn || '' }, nameChildren);
		tr.appendChild(nameTd);
		/* 58g：SSID 列已去掉——SSID 详情在「配置 Wi-Fi」弹层与 Wi-Fi 配置页体现 */
		tr.appendChild(E('td', {}, a.clients != null ? String(a.clients) : '--'));
		tr.appendChild(E('td', { 'class': 'td-mono' }, a.ip || '--'));
		tr.appendChild(E('td', { 'class': 'td-mono td-dim' }, a.mac || '--'));
		tr.appendChild(E('td', {}, a.online ? T('在线', 'online') : T('离线', 'offline')));
		tr.appendChild(E('td', { 'class': 'td-dim' }, a.model || '--'));
		/* 上线时间 = WAP 正常连接到 WAC 的时刻（绝对时间） */
		tr.appendChild(E('td', {}, a.online_ts ? new Date(a.online_ts * 1000).toLocaleString() : '--'));
		tr.appendChild(E('td', {}, fmtUp(a.uptime)));
		const ops = E('td', {});
		if (!a.self) {
			const btn = E('button', { 'class': 'btn cbi-button', click: ui.createHandlerFn(self, 'openPerAp', a.sn) }, T('单独配置', 'Configure'));
			ops.appendChild(btn);
		} else {
			/* 58o：本机 AP——配置走「主人网络/射频设置」页，不下发 adopt */
			ops.appendChild(E('span', { 'class': 'td-dim' }, T('本机', 'Local')));
		}
		tr.appendChild(ops);
		this._rows[a.sn] = { tr: tr, data: a };
		return tr;
	},

	refresh(ev) {
		return window.location.reload();
	},

	/* 58q9：改名弹层——wacd.rename 写 uci 别名（agent 上报名不覆盖别名）
	 * LuCI createHandlerFn 实测约定：fn(argsArray, ev)——params 数组整体为第一参，event 为第二参（修 isTrusted 坑） */
	openRename(params, ev) {
		const sn = params[0], cur = params[1];
		const inp = E('input', { 'class': 'cbi-input-text', type: 'text', value: cur, maxlength: '64' });
		ui.showModal(T('修改名称', 'Rename'), [
			E('p', { 'class': 'td-dim' }, T('名称写入 AC 台账并下发到设备（落地为设备 hostname，重启保持）。设备离线时仅记台账别名，设备上线后再次改名即同步。', 'The name is stored on the AC and pushed to the device as its hostname (persists across reboot). Offline APs get an alias only; it syncs on the next rename once back online.')),
			inp,
			E('div', { 'class': 'right', 'style': 'margin-top:10px' }, [
				E('button', { 'class': 'btn', click: ui.hideModal }, T('取消', 'Cancel')),
				E('button', { 'class': 'btn cbi-button-positive important', click: ui.createHandlerFn(this, 'doRename', [sn, inp]) }, T('保存', 'Save'))
			])
		]);
		setTimeout(() => inp.focus(), 50);
	},

	doRename(params, ev) {
		const sn = params[0], inp = params[1];
		const name = String(inp.value || '').trim();
		/* 兜底：Event 被 JSON.stringify 后只剩 isTrusted——拒绝序列化对象被当成名称写入 */
		if (/^\{.*"isTrusted".*\}$/.test(name) || (/^[\[{].*[\]}]$/.test(name) && name.length > 2)) {
			ui.addNotification(null, E('p', {}, T('名称包含非法内容，请输入纯文本。', 'Name contains invalid content; plain text only.')), 'error');
			return;
		}
		if (!name) { ui.addNotification(null, E('p', {}, T('名称不能为空。', 'Name cannot be empty.')), 'error'); return; }
		callRename(sn, name).then(res => {
			ui.hideModal();
			if (res && res.code == 'ok') {
				ui.addNotification(null, E('p', {}, T('已改名。', 'Renamed.')), 'info');
				window.location.reload();
			} else
				ui.addNotification(null, E('p', {}, T('改名失败：', 'Rename failed: ') + ((res && res.code) || '?')), 'error');
		}).catch(e => {
			ui.hideModal();
			ui.addNotification(null, E('p', {}, T('改名失败：', 'Rename failed: ') + (e && e.message || e)), 'error');
		});
	},

	/* 58q9：批量重启/复位（同 createHandlerFn 约定：params 数组第一参） */
	batchOp(params, ev) {
		const cmd = params[0];
		const sns = Object.keys(this._sel || {}).filter(sn => this._sel[sn]);
		if (!sns.length) {
			ui.addNotification(null, E('p', {}, T('请先勾选要操作的 AP。', 'Select APs first.')), 'warning');
			return;
		}
		const msg = cmd == 'reboot'
			? T('将对 %d 台 AP 执行重启（整机断电重启，约 1–2 分钟恢复），确认？', 'Reboot %d AP(s)? They will be offline for 1-2 minutes.')
			: T('将对 %d 台 AP 执行复位（解除纳管并恢复无线出厂设置，需重新认领），确认？', 'Reset %d AP(s)? Managed config is wiped and factory wireless restored; re-claim required.');
		if (!confirm(msg.format(sns.length))) return;
		Promise.all(sns.map(sn =>
			L.resolveDefault(callSend(sn, '{}', cmd), { code: 'rpc_error' }).then(r => ({ sn: sn, code: (r && r.code) || '?' }))
		)).then(results => {
			const ok = results.filter(r => r.code == 'ok' || r.code == 'queued_offline');
			const bad = results.filter(r => !(r.code == 'ok' || r.code == 'queued_offline'));
			td.toast(ok.length ? T('%d 台已接受 %s 命令。', '%d AP(s) accepted %s.') .format(ok.length, cmd == 'reboot' ? T('重启', 'reboot') : T('复位', 'reset'))
				: T('没有 AP 接受命令。', 'No AP accepted the command.'));
			if (bad.length)
				ui.addNotification(null, E('p', {}, T('以下 AP 下发失败：', 'Failed: ') + bad.map(r => `${r.sn}(${r.code})`).join(', ')), 'error');
			/* 复位后 AP 将解纳管重启——1s 后刷新台账 */
			setTimeout(() => window.location.reload(), 1500);
		});
	},

	/* 58d：doCheck/doSelfheal 已删——漂移检查与自愈由 wacd 周期自动化（tick 每 300s 扫描、600s 防抖），
	 * 用户不参与；台账 drift 列保留展示（信息可见） */

	/* P1（配置模板与 Per-AP 差异下发方案 §5，20261226 修订）：单 AP 独立配置弹层——点击「单独配置」
	 * 直接进入、现值预填（所见即所得）；射频走 wacd.per_ap 覆盖（仅该 AP 生效，与模板等值字段
	 * 保存时自动剔除），管理 IP 走 58q lan 通道；SSID/密码不走 per-AP（全局模板下发）。
	 * 「恢复模板」删除该 AP 覆盖回到模板值。有覆盖的 AP 名称旁显「差异 N」徽标。 */
	openPerAp(sn, ev) {
		const row = this._rows[sn];
		if (row && !row.data.online)
			ui.addNotification(null, E('p', {}, T('该 AP 当前离线，配置将在其上线后由补推/自愈链路送达。', 'AP offline; config will arrive via queue/self-heal.')), 'warning');
		const data = (row && row.data) || {};
		const lan = data.lan || {};
		const self = this;
		return callPerAp(sn, 'get', '').then(g => {
			const tpl = (g && g.template) || {};
			const ov = (g && g.overrides) || {};
			const count = (g && g.count) || 0;
			const tplR = {};
			for (const r of (tpl.radio || [])) tplR[r.band] = r;
			const f = {};
			const unHt = (ht, band) => {
				const up = String(ht || '').toUpperCase();
				let proto = 'HE', bw = '80';
				if (up.indexOf('HE') == 0) { proto = 'HE'; bw = up.slice(2); }
				else if (up.indexOf('VHT') == 0) { proto = 'VHT'; bw = up.slice(3); }
				else if (up.indexOf('HT') == 0) { proto = 'HT'; bw = up.slice(2); }
				else { proto = 'NOHT'; bw = '20'; }
				return { proto: proto == 'HE' ? '11ax' : proto == 'VHT' ? '11ac' : proto == 'HT' ? '11n' : (band == '2g' ? '11g' : '11a'), bw: bw };
			};
			const mkSel = (opts, def) => E('select', { 'class': 'cbi-input-select' },
				opts.map(c => E('option', { value: c, selected: c == def ? 'selected' : null }, c)));
			const grid = (label, ...els) => E('div', { 'class': 'td-item' }, [ E('span', { 'class': 'td-k' }, label), ...els ]);

			/* —— 射频：band 块（现值预填=覆盖值或模板值；所见即所得，保存即覆盖） —— */
			const bandUI = (band, title, protos, bws, chans) => {
				const t = tplR[band] || {};
				const o = (ov.radio && ov.radio[band]) || {};
				const cur = unHt(o.htmode || t.htmode, band);
				const chan0 = (o.channel != null) ? String(o.channel) : String(t.channel || 'auto');
				const pwr0 = (o.txpower != null) ? String(o.txpower) : String(t.txpower || '100');
				const selP = mkSel(protos, cur.proto), selB = mkSel(bws, cur.bw),
					selC = mkSel(chans, chan0), inpP = E('input', { 'class': 'cbi-input-text', type: 'number', min: '1', max: '100', value: pwr0, placeholder: '1-100' });
				f['proto' + band] = selP; f['bw' + band] = selB; f['chan' + band] = selC; f['pwr' + band] = inpP;
				return E('div', { 'class': 'td-band' }, [
					E('h3', {}, title),
					grid(T('协议', 'Protocol'), selP),
					grid(T('带宽 (MHz)', 'Bandwidth'), selB),
					grid(T('信道', 'Channel'), selC),
					grid(T('功率 (%)', 'TX power'), inpP)
				]);
			};

			const paneRF = E('div', {}, [
				bandUI('2g', T('2.4G 射频', '2.4G radio'), ['11ax', '11n', '11g'], ['20', '40'],
					['auto', '1', '2', '3', '4', '5', '6', '7', '8', '9', '10', '11', '12', '13']),
				bandUI('5g', T('5G 射频', '5G radio'), ['11ax', '11ac', '11n', '11a'], ['20', '40', '80', '160'],
					['auto', '36', '40', '44', '48', '52', '56', '60', '64', '100', '104', '108', '112', '116', '120', '124', '128', '132', '136', '140', '149', '153', '157', '161', '165']),
				E('p', { 'class': 'td-dim' }, T('预填当前生效值（模板值或已单独设置的覆盖值）。修改并保存即成为该 AP 的单独配置（仅此一台生效）；与模板一致的字段保存时自动剔除；恢复模板用左下角按钮。SSID/密码由 Wi-Fi 配置页统一管理。功率为最大发射功率的百分比。', 'Shows the current effective values. Saving changes makes them per-AP overrides (this AP only); fields equal to the template are pruned; use Restore template to reset. SSID/key are managed globally; power is % of max.'))
			]);

			/* SSID/密码不走 per-AP 覆盖（P1 定案修订 §2.5）：由 Wi-Fi 配置页全局模板下发 */

			/* —— 网络（58q：lan 通道，per-AP 语义） —— */
			const isDhcp = (lan.proto != 'static');
			const ro = (v) => { const e = E('input', { 'class': 'cbi-input-text', readonly: 'readonly', value: v || '--' }); e.style.background = '#f2f3f5'; e.style.color = '#8a8f99'; return e; };
			const ed = (v, ph) => E('input', { 'class': 'cbi-input-text', value: v || '', placeholder: ph || '' });
			f.netMode = mkSel([T('自动获取', 'DHCP'), T('手动指定', 'Static')], isDhcp ? T('自动获取', 'DHCP') : T('手动指定', 'Static'));
			f.lanIp = isDhcp ? ro(lan.ipaddr) : ed(lan.ipaddr);
			f.lanMask = isDhcp ? ro(lan.netmask) : ed(lan.netmask, '255.255.255.0');
			f.lanGw = isDhcp ? ro(lan.gateway) : ed(lan.gateway);
			f.lanDns1 = isDhcp ? ro(lan.dns1) : ed(lan.dns1);
			f.lanDns2 = isDhcp ? ro(lan.dns2) : ed(lan.dns2);
			const netFields = [f.lanIp, f.lanMask, f.lanGw, f.lanDns1, f.lanDns2];
			const netBlock = E('div', { 'class': 'td-band' }, [
				E('h3', {}, T('网络配置', 'Network')),
				grid(T('获取方式', 'Mode'), f.netMode),
				grid(T('IP 地址', 'IP address'), ...netFields.slice(0, 1)),
				grid(T('子网掩码', 'Netmask'), ...netFields.slice(1, 2)),
				grid(T('网关', 'Gateway'), ...netFields.slice(2, 3)),
				grid(T('主 DNS', 'Primary DNS'), ...netFields.slice(3, 4)),
				grid(T('次 DNS', 'Secondary DNS'), ...netFields.slice(4, 5)),
				E('p', { 'class': 'td-dim' }, T('自动获取时显示当前 DHCP 获取到的地址（只读）。改错网关/IP 会触发 90s 自动回滚保护。', 'DHCP mode shows the current lease read-only. Bad static settings trigger 90s auto-rollback.'))
			]);
			f.netMode.addEventListener('change', () => {
				const dhcp = f.netMode.value == T('自动获取', 'DHCP');
				netFields.forEach(el => { if (dhcp) { el.setAttribute('readonly', 'readonly'); } else { el.removeAttribute('readonly'); } });
			});
			const paneNet = E('div', {}, [netBlock]);

			/* —— tab 切换：网络 | 射频（SSID 走全局模板页，不在本弹层） —— */
			const tabNet = E('button', { 'class': 'btn' }, T('网络', 'Network'));
			const tabRF = E('button', { 'class': 'btn cbi-button-action important' }, T('射频', 'RF'));
			const tabs = E('div', { 'class': 'right', style: 'margin-bottom:8px' }, [tabNet, tabRF]);
			const showPane = (idx) => {
				paneNet.style.display = idx == 0 ? '' : 'none';
				paneRF.style.display = idx == 1 ? '' : 'none';
				tabNet.className = idx == 0 ? 'btn cbi-button-action important' : 'btn';
				tabRF.className = idx == 1 ? 'btn cbi-button-action important' : 'btn';
			};
			tabNet.addEventListener('click', () => showPane(0));
			tabRF.addEventListener('click', () => showPane(1));
			const body = E('div', {}, [tabs, paneNet, paneRF]);
			showPane(0);  /* 58q4：默认显示网络页 */

			const btns = [
				E('button', { 'class': 'btn', click: ui.hideModal }, T('取消', 'Cancel')),
				E('button', { 'class': 'btn cbi-button-positive important', click: ui.createHandlerFn(self, 'doPerApSave', [sn, f, tpl]) }, T('保存并下发', 'Dispatch'))
			];
			if (count > 0)
				btns.unshift(E('button', { 'class': 'btn cbi-button-negative', click: ui.createHandlerFn(self, 'doPerApClear', [sn]) }, T('恢复模板', 'Restore template')));
			ui.showModal(T('AP 单独配置', 'Per-AP Config') + (count > 0 ? T('（已单独设置 %s 项）', ' (%d override(s))').format(count) : ''), [body, E('div', { 'class': 'right' }, btns)]);
		}).catch(e => {
			ui.addNotification(null, E('p', {}, T('读取单 AP 配置失败：', 'Failed to load per-AP config: ') + (e && e.message || e)), 'error');
		});
	},

	doPerApSave(params, ev) {
		const sn = params[0], f = params[1], tpl = params[2] || {};
		const ov = { radio: {} };
		const tplR = {};
		for (const r of (tpl.radio || [])) tplR[r.band] = r;
		const p = (v, def) => { const n = parseInt(v, 10); return (n >= 1 && n <= 100) ? n : def; };
		for (const band of ['2g', '5g']) {
			const proto = f['proto' + band].value, bw = f['bw' + band].value;
			const legacy = (band == '2g' && proto == '11g') || (band == '5g' && proto == '11a');
			const r = { channel: String(f['chan' + band].value || 'auto'), txpower: String(p(f['pwr' + band].value, 100)) };
			if (!legacy) { r.hwmode = band == '2g' ? '11g' : '11a'; r.htmode = (proto == '11ax' ? 'HE' : (proto == '11ac' ? 'VHT' : 'HT')) + bw; }
			/* P1 定案修订（§2.5）：与模板等值的字段/频段不进覆盖（所见即所得，零无意义差异） */
			const t = tplR[band] || {};
			const diff = Object.keys(r).some(k => String(t[k] != null ? t[k] : '') !== String(r[k]));
			if (diff) ov.radio[band] = r;
		}
		if (!Object.keys(ov.radio).length) delete ov.radio;
		const hasOv = ov.radio;
		const dhcpMode = f.netMode.value == T('自动获取', 'DHCP');
		const lanPl = dhcpMode ? null : { mode: 'static', ipaddr: f.lanIp.value.trim(), netmask: f.lanMask.value.trim() || '255.255.255.0',
			gateway: f.lanGw.value.trim(), dns1: f.lanDns1.value.trim(), dns2: f.lanDns2.value.trim() };
		if (lanPl && !lanPl.ipaddr) { ui.addNotification(null, E('p', {}, T('手动指定模式需要填写 IP 地址。', 'Static mode requires an IP address.')), 'error'); return; }
		const chain = hasOv ? callPerAp(sn, 'set', JSON.stringify(ov)) : Promise.resolve({ code: 'ok' });
		return chain.then(r => {
			if (r && r.code != 'ok') throw new Error((r && r.code) || '?');
			const p2 = lanPl ? callAdopt(sn, { lan: lanPl }) : Promise.resolve();
			return p2.then(() => {
				ui.hideModal();
				ui.addNotification(null, E('p', {}, T('已保存并下发（仅该 AP 生效，稍后自动应用）。', 'Saved and dispatched (this AP only; applies shortly).')), 'info');
				setTimeout(() => window.location.reload(), 1500);
			});
		}).catch(e => {
			ui.addNotification(null, E('p', {}, T('下发失败：', 'Dispatch failed: ') + (e && e.message || e)), 'error');
		});
	},

	/* 恢复模板：删除该 AP 的 per-AP 覆盖文件并重发合并结果（=模板），仅该 AP 生效 */
	doPerApClear(params, ev) {
		const sn = params[0];
		return callPerAp(sn, 'clear', '').then(r => {
			if (r && r.code == 'ok') {
				ui.addNotification(null, E('p', {}, T('已恢复模板值，正在下发。', 'Restored to template; dispatching.')), 'info');
				setTimeout(() => window.location.reload(), 1500);
			} else
				ui.addNotification(null, E('p', {}, T('恢复失败：', 'Restore failed: ') + ((r && r.code) || '?')), 'error');
		}).catch(e => {
			ui.addNotification(null, E('p', {}, T('恢复失败：', 'Restore failed: ') + (e && e.message || e)), 'error');
		});
	},

	handleSaveApply: null,
	add() {}
});
