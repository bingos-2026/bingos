'use strict';
'require view';
'require fs';
'require poll';
'require bingo.common as td';

/* 设备子页：
   DHCP列表 — 表格（用户名/IP/MAC/连接时长/固定IP）
   无线用户 — 频段/信号强度/上下行协商速率
   行内「固定IP」一键写入静态租约（/usr/libexec/bingo-devices.sh）。 */

const T = td.T, icon = td.icon, esc = td.esc;
const VIEWS = [
	[ 'wifi', 'Wi‑Fi', c => c.online && c.conn == 'wifi' ],
	[ 'wired', T('有线', 'Wired'), c => c.online && c.conn != 'wifi', T('局域网', 'LAN') ],
	[ 'off', T('最近连接过', 'Recently seen'), c => !c.online ]
];
/* 按当前路径决定子页形态 */
function pageMode() {
	const p = location.pathname;
	if (/bingo\/dhcplist/.test(p)) return { mode: 'dhcp',   title: T('DHCP 列表', 'DHCP list') };
	if (/bingo\/online/.test(p)) return { mode: 'list', title: T('在线用户', 'Online'), filter: c => c.online };
	if (/bingo\/wclients/.test(p)) return { mode: 'wifi',   title: T('无线用户', 'Wi‑Fi clients'), filter: c => c.online && c.conn == 'wifi' };
	if (/bingo\/wdclients/.test(p)) return { mode: 'list',  title: T('有线用户', 'Wired clients'), filter: c => c.online && c.conn != 'wifi' };
	if (/bingo\/rclients/.test(p)) return { mode: 'list',   title: T('最近连接', 'Recently connected'), filter: c => !c.online };
	return { mode: 'dhcp', title: T('DHCP 列表', 'DHCP list') };
}

return view.extend({
	load() {
		if (!td.active) {
			location.replace(L.url('admin/status/overview'));
			return new Promise(() => {});
		}
		return Promise.all([ td.clients(), this.callStatic([ 'static' ]) ]);
	},

	callStatic(args) {
		return L.resolveDefault(fs.exec('/usr/libexec/bingo-devices.sh', args), { stdout: '' }).then(r => r.stdout || '');
	},

	parseStatics(out) {
		const map = {};
		(out || '').split('\n').forEach(line => {
			const m = line.match(/mac=([0-9A-Fa-f:]+)/);
			if (m) map[m[1].toUpperCase()] = line;
		});
		return map;
	},

	render(list, statics_out) {
		this.mode = pageMode();
		this.statics = this.parseStatics(statics_out || '');
		const table = this.mode.mode == 'dhcp'
			? `<section class="td-card td-tablecard"><table class="table" id="td-dtable">
				<thead><tr>
					<th>${esc(T('用户名', 'Name'))}</th><th>IP</th><th>MAC</th><th>${esc(T('租约剩余', 'Lease left'))}</th><th></th>
				</tr></thead>
				<tbody id="td-dbody"></tbody>
			</table><p class="td-empty-row" id="td-tempty" hidden>${esc(T('这里暂时没有设备', 'No devices here'))}</p></section>`
			: `<section class="td-card"><div class="td-devlist" id="td-dlist"></div></section>`;
		const root = td.html(`<div class="td-devices">
			<div class="td-head"><div>
				<h1 class="td-serif">${esc(this.mode.title)}</h1>
				<p class="td-sub" id="td-dsum">&nbsp;</p>
			</div></div>
			${table}
		</div>`);

		this.root = root;
		this.list = list;
		root.addEventListener('click', ev => {
			const b = ev.target.closest('[data-fix]');
			if (b) this.fixIp(b.dataset.fix, b.dataset.ip, b.dataset.name, b);
		});
		this.paint(list);
		poll.add(() => Promise.all([ td.clients(), this.callStatic([ 'static' ]) ]).then(([ l, s ]) => {
			this.statics = this.parseStatics(s);
			this.paint(l);
		}), 5);
		return root;
	},

	fixIp(mac, ip, name, btn) {
		if (!ip) { td.toast(T('该设备没有 IP，暂无法固定', 'Device has no IP')); return; }
		if (this.statics[mac.toUpperCase()]) { td.toast(T('已在静态 IP 列表中', 'Already reserved')); return; }
		btn.disabled = true;
		this.callStatic([ 'addstatic', mac, ip, name || '' ]).then(out => {
			this.statics = this.parseStatics(this._last_static_out = out);
			td.toast(out.indexOf('ok') == 0 ? T('已添加到静态 IP 列表', 'Added to static list') : T('添加失败：', 'Failed: ') + out);
			this.paint(this.list);
		});
	},

	paint(list) {
		this.list = list;
		const on = list.filter(c => c.online);
		const $ = id => this.root.querySelector('#' + id);
		$('td-dsum').textContent = on.length
			? T(`现在有 ${on.length} 台设备在线。`, `${on.length} device${on.length == 1 ? '' : 's'} online right now.`)
			: T('现在没有设备在线。', 'No devices online right now.');

		if (this.mode.mode == 'dhcp') {
			const rows = list;
			const html = rows.length ? rows.map(c => this.drow(c)).join('') : '';
			const body = $('td-dbody');
			if (body._html !== html) body.innerHTML = body._html = html;
			$('td-tempty').hidden = rows.length > 0;
		} else {
			const rows = list.filter(this.mode.filter || (c => c.online));
			const html = rows.length ? rows.map(c => this.row(c)).join('') : `<div class="td-empty-row">${esc(T('这里暂时没有设备', 'No devices here'))}</div>`;
			const box = $('td-dlist');
			if (box._html !== html) box.innerHTML = box._html = html;
		}
	},

	action(c) {
		const macU = (c.mac || '').toUpperCase();
		if (macU && this.statics && this.statics[macU]) return `<span class="td-tag">${esc(T('静态IP', 'Static'))}</span>`;
		if (c.mac && c.ip) return `<button type="button" class="btn small" data-fix="${esc(c.mac)}" data-ip="${esc(c.ip)}" data-name="${esc(c.display || '')}">${esc(T('固定IP', 'Reserve IP'))}</button>`;
		return '';
	},

	/* DHCP 列表行：用户名 / IP / MAC / 连接时长 / 固定IP */
	drow(c) {
		const since = c.expires > 0 ? T('剩余 ', '') + td.duration(c.expires) : '—';
		return `<tr>
			<td><b>${esc(c.display)}</b></td>
			<td>${esc(c.ip || '—')}</td>
			<td>${esc(c.mac || '—')}</td>
			<td>${esc(since)}</td>
			<td>${this.action(c)}</td>
		</tr>`;
	},

	row(c) {
		const meta = [ this.action(c) ];
		let sub;
		if (!c.online) sub = c.expires > 0 ? T('租约剩余 ', 'Lease ') + td.duration(c.expires) : T('离线', 'Offline');
		else if (c.conn == 'wifi') {
			const [ s ] = td.signal(c.signal);
			sub = `Wi‑Fi ${td.bandName(c.band)} · ${s}${c.signal ? ` (${c.signal} dBm)` : ''}`;
			/* 上下行协商速率 */
			const rx = c.rx_rate ? Math.round(c.rx_rate) : 0, tx = c.tx_rate ? Math.round(c.tx_rate) : 0;
			if (rx || tx) meta.unshift(`<span><b>↓${rx} ↑${tx}</b> Mbps</span>`);
			if (c.since) meta.push(`<span>${esc(T('已连接 ', 'Connected ') + td.duration(c.since))}</span>`);
		}
		else sub = td.connName(c);
		if (c.ip) meta.push(`<span>${esc(c.ip)}</span>`);

		return `<div class="td-dev"><div class="td-av">${icon(c.kind)}</div><div class="nm"><b>${esc(c.display)}</b><small>${esc(sub)}</small></div><div class="meta">${meta.join('')}</div></div>`;
	},

	handleSave: null,
	handleSaveApply: null,
	handleReset: null
});
