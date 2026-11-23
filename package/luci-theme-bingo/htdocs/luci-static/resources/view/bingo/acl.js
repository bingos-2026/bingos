'use strict';
'require view';
'require ui';
'require uci';
'require rpc';
'require bingo.common as td';

/* 无线黑白名单页 —— Wi-Fi 组第六个子页。
 * 模式：关闭 / 黑名单（名单内禁止连接）/ 白名单（仅名单内可连接）。
 * 名单作用于两频段（radio 级 macfilter/maclist，default_* 段上写，不新建段）。
 * MAC 校验 xx:xx:xx:xx:xx:xx（大小写不敏感，统一小写存储）。 */

const T = td.T, esc = td.esc;
const MACRE = /^([0-9a-fA-F]{2}:){5}[0-9a-fA-F]{2}$/;

return view.extend({
	load() {
		return L.resolveDefault(uci.load('wireless'), null).then(() => {
			let mode = 'disable', macs = [];
			for (const i of uci.sections('wireless', 'wifi-iface')) {
				const mf = i.macfilter || 'disable';
				if (mode == 'disable' && mf != 'disable') mode = mf;
				for (const m of (i.maclist || []))
					if (macs.indexOf(m.toLowerCase()) < 0) macs.push(m.toLowerCase());
			}
			return { mode: mode, macs: macs };
		});
	},

	render(data) {
		const mode = E('select', { id: 'acl-mode', 'class': 'net-i' }, [
			E('option', { value: 'disable' }, [T('关闭（所有人可连接）', 'Off')]),
			E('option', { value: 'deny' }, [T('黑名单（名单内禁止连接）', 'Blacklist')]),
			E('option', { value: 'allow' }, [T('白名单（仅名单内可连接）', 'Whitelist')])
		]);
		mode.value = data.mode;
		this._ctx = { mode: mode };

		const tbody = E('tbody', { id: 'acl-tbody' });
		const rows = () => {
			tbody.innerHTML = '';
			const macs = this._ctx.macs || [];
			if (!macs.length)
				tbody.appendChild(E('tr', {}, [E('td', { colspan: '2', style: 'text-align:center;color:#888;padding:10px' }, [T('名单为空，点击下方按钮添加设备 MAC。', 'List is empty.')])]));
			macs.forEach((m, i) => {
				const tr = E('tr', { 'data-i': String(i), 'class': 'rt-row' }, [
					E('td', {}, [E('input', { 'class': 'net-i', value: m, placeholder: 'AA:BB:CC:DD:EE:FF' })]),
					E('td', {}, [E('button', { 'class': 'btn small rt-del' }, [T('删除', 'Delete')])])
				]);
				tr.querySelector('.rt-del').addEventListener('click', () => {
					this._ctx.macs.splice(i, 1); rows();
				});
				tbody.appendChild(tr);
			});
		};
		this._ctx.macs = data.macs;
		this._ctx.rows = rows;
		rows();

		const addBtn = E('button', { 'class': 'btn small' }, [T('＋ 添加 MAC', '＋ Add MAC')]);
		addBtn.addEventListener('click', () => {
			this._ctx.macs.push('');
			rows();
		});

		const applyBtn = E('button', { 'class': 'btn primary large', 'style': 'margin-top:14px' }, [T('保存并应用', 'Save and apply')]);
		applyBtn.addEventListener('click', ui.createHandlerFn(this, 'apply'));

		return E('div', { 'class': 'td-acl' }, [
			E('div', { 'class': 'td-head' }, [
				E('h1', {}, [T('无线黑白名单', 'MAC Filter')]),
				E('small', {}, [T('黑名单：名单内设备无法连接 Wi-Fi；白名单：仅名单内设备可连接。名单对 2.4G 和 5G 同时生效。', 'Blacklist blocks listed devices; whitelist allows only listed ones. Applies to both bands.')])
			]),
			E('section', { 'class': 'td-card td-sect' }, [
				E('div', { 'class': 'td-head' }, [E('h2', {}, [T('过滤模式', 'Filter mode')])]),
				E('div', { 'class': 'net-f' }, [E('label', { 'for': 'acl-mode' }, [T('模式', 'Mode')]), mode])
			]),
			E('section', { 'class': 'td-card td-sect' }, [
				E('div', { 'class': 'td-head' }, [E('h2', {}, [T('设备名单', 'Device list')])]),
				E('table', { id: 'acl-tbl' }, [
					E('thead', {}, [E('tr', {}, [
						E('th', { style: 'width:70%' }, ['MAC 地址']),
						E('th', { style: 'width:30%' }, [T('操作', 'Action')])
					])]),
					tbody
				]),
				E('div', { style: 'margin-top:8px' }, [addBtn])
			]),
			applyBtn,
			E('div', { id: 'acl-result' })
		]);
	},

	apply() {
		const mode = this._ctx.mode.value;
		const macs = [];
		document.querySelectorAll('#acl-tbody tr').forEach(tr => {
			if (tr.children.length < 2) return;
			const v = (tr.querySelector('input') || {}).value || '';
			const mac = v.trim().toLowerCase();
			if (mac && MACRE.test(mac) && macs.indexOf(mac) < 0) macs.push(mac);
		});
		if (mode != 'disable') {
			if (!macs.length) { td.toast(T('名单为空，请先添加 MAC 地址', 'List is empty')); return; }
			for (const m of macs)
				if (!MACRE.test(m)) { td.toast(T('MAC 格式不正确：', 'Invalid MAC: ') + m); return; }
		}
		return uci.load('wireless').then(() => {
			/* hostapd.sh 只从 wifi-iface(bss) 段读 macfilter —— 写到每个 radio 下的所有 iface */
			const want = {};
			for (const r of uci.sections('wireless', 'wifi-device')) want[r['.name']] = true;
			for (const i of uci.sections('wireless', 'wifi-iface')) {
				if (!want[i.device]) continue;
				if (mode == 'disable') {
					uci.unset('wireless', i['.name'], 'macfilter');
					uci.unset('wireless', i['.name'], 'maclist');
				} else {
					uci.set('wireless', i['.name'], 'macfilter', mode);
					uci.set('wireless', i['.name'], 'maclist', macs);
				}
			}
			return uci.save().then(() => uci.apply(120, false)).then(() => {
				document.getElementById('acl-result').innerHTML = '<div class="alert-message info"><h4>' + esc(T('已保存并应用。', 'Saved and applied.')) + '</h4></div>';
			}).catch(e => {
				const msg = (e && (e.message || e.error || e.stderr)) ? String(e.message || e.error || e.stderr) : JSON.stringify(e);
				document.getElementById('acl-result').innerHTML =
					'<div class="alert-message error"><h4>' + esc(T('应用失败：', 'Apply failed: ') + msg) + '</h4></div>';
			});
		});
	}
});
