'use strict';
'require view';
'require ui';
'require uci';
'require rpc';
'require bingo.common as td';

/* 家长控制页 —— Wi-Fi 组第四个子页。
 * 规则模型（自建 /etc/config/parent_control，具名段 pcN）：
 *   name=设备名(备注)  ip=目标设备 IPv4  mark=防火墙标记(0x10+N，便于抓包/联动核对)
 *   enabled=是否生效
 * 应用时同步 firewall 具名规则 pcN（fw4 set_mark + REJECT 出外网），关闭时整条移除。
 * 按设备名备注、按 IP 精确管控；mark 可在 /proc/net/nf_conntrack 里核对命中。 */

const T = td.T, esc = td.esc;
const callFwReload = rpc.declare({ object: 'uci', method: 'apply', params: ['rollback', 'timeout'], expect: { '': {} } });

function rules() {
	const out = [];
	for (const s of uci.sections('parent_control', 'rule'))
		out.push({ sid: s['.name'], name: s.name || '', ip: s.ip || '', mark: s.mark || '', enabled: s.enabled != '0' });
	return out;
}

return view.extend({
	load() { return L.resolveDefault(uci.load('parent_control'), null).then(() => ({ list: rules() })); },

	render(data) {
		const tbody = E('tbody', { id: 'pc-tbody' });
		const rows = () => {
			tbody.innerHTML = '';
			const list = rules();
			if (!list.length)
				tbody.appendChild(E('tr', {}, [E('td', { colspan: '5', style: 'text-align:center;color:#888;padding:10px' }, [T('暂无规则，点击下方按钮添加设备。', 'No rules yet.')])]));
			list.forEach((r, i) => {
				const sw = E('select', { 'class': 'net-i' }, [
					E('option', { value: '1' }, [T('启用', 'On')]),
					E('option', { value: '0' }, [T('停用', 'Off')])
				]);
				sw.value = r.enabled ? '1' : '0';
				const tr = E('tr', { 'class': 'rt-row', 'data-sid': r.sid }, [
					E('td', {}, [E('input', { 'class': 'net-i', value: r.name, placeholder: T('设备名，如：孩子的手机', 'Device name') })]),
					E('td', {}, [E('input', { 'class': 'net-i', value: r.ip, placeholder: '192.168.1.100' })]),
					E('td', { style: 'color:#888' }, [r.mark || '—']),
					E('td', {}, [sw]),
					E('td', {}, [E('button', { 'class': 'btn small rt-del' }, [T('删除', 'Delete')])])
				]);
				const [nI, ipI, , swS] = tr.children;
				tr.querySelector('.rt-del').addEventListener('click', () => { uci.remove('parent_control', r.sid); rows(); });
				sw.addEventListener('change', () => { uci.set('parent_control', r.sid, 'enabled', sw.value); });
				nI.addEventListener('input', () => { uci.set('parent_control', r.sid, 'name', nI.value); });
				ipI.addEventListener('input', () => { uci.set('parent_control', r.sid, 'ip', ipI.value.trim()); });
				nI.addEventListener('change', () => { uci.set('parent_control', r.sid, 'name', nI.value); });
				ipI.addEventListener('change', () => { uci.set('parent_control', r.sid, 'ip', ipI.value.trim()); });
				tbody.appendChild(tr);
			});
		};
		rows();

		const addBtn = E('button', { 'class': 'btn small' }, [T('＋ 添加设备', '＋ Add device')]);
		addBtn.addEventListener('click', () => {
			const sid = uci.add('parent_control', 'rule') || ('pc' + Date.now().toString(36));
			uci.set('parent_control', sid, 'name', '');
			uci.set('parent_control', sid, 'ip', '');
			uci.set('parent_control', sid, 'mark', '0x' + (0x10 + rules().length).toString(16));
			uci.set('parent_control', sid, 'enabled', '1');
			rows();
		});

		const applyBtn = E('button', { 'class': 'btn primary large', 'style': 'margin-top:14px' }, [T('保存并应用', 'Save and apply')]);
		applyBtn.addEventListener('click', ui.createHandlerFn(this, 'apply'));

		return E('div', { 'class': 'td-parent' }, [
			E('div', { 'class': 'td-head' }, [
				E('h1', {}, [T('家长控制', 'Parental Control')]),
				E('small', {}, [T('按设备名与 IP 禁止指定设备上网；mark 用于防火墙标记，可在诊断里核对命中。', 'Block specific devices (by name & IP) from the Internet. A firewall mark is set for verification.')])
			]),
			E('section', { 'class': 'td-card td-sect' }, [
				E('div', { 'class': 'td-head' }, [E('h2', {}, [T('管控规则', 'Rules')])]),
				E('table', { id: 'pc-tbl' }, [
					E('thead', {}, [E('tr', {}, [
						E('th', { style: 'width:26%' }, [T('设备名', 'Device name')]),
						E('th', { style: 'width:24%' }, [T('IP 地址', 'IP address')]),
						E('th', { style: 'width:12%' }, ['Mark']),
						E('th', { style: 'width:16%' }, [T('状态', 'Status')]),
						E('th', { style: 'width:14%' }, [T('操作', 'Action')])
					])]),
					tbody
				]),
				E('div', { style: 'margin-top:8px' }, [addBtn])
			]),
			applyBtn,
			E('div', { id: 'pc-result' })
		]);
	},

	apply() {
		/* 统一从 DOM 收集（不依赖行内 change/input 监听） */
		document.querySelectorAll('#pc-tbody tr').forEach(tr => {
			if (tr.children.length < 5) return;
			const sid = tr.dataset.sid;
			if (!sid) return;
			uci.set('parent_control', sid, 'name', tr.children[0].querySelector('input').value.trim());
			uci.set('parent_control', sid, 'ip', tr.children[1].querySelector('input').value.trim());
			uci.set('parent_control', sid, 'enabled', tr.children[3].querySelector('select').value);
		});
		const list = rules();
		const okIP = ip => /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.test(ip) &&
			ip.split('.').every(o => +o >= 0 && +o <= 255);
		for (const r of list)
			if (r.enabled && r.ip && !okIP(r.ip)) {
				td.toast(T('设备「', 'Device ') + r.name + T('」IP 格式不正确', '": invalid IP')); return;
			}
		/* 同步 firewall 具名规则：先清全部 pc*，再落当前启用项 */
		const sync = L.resolveDefault(uci.load('firewall'), null).then(() => {
			for (const s of uci.sections('firewall', 'rule'))
				if ((s['.name'] || '').indexOf('pc_') === 0 || s['.name'] === 'pc_ctrl') uci.remove('firewall', s['.name']);
			for (const r of list) {
				if (!r.enabled || !r.ip) continue;
				const base = 'pc_' + (r.sid || 'x');
				const mkSid = base + '_mark', rjSid = base + '_rej';
				const common = (sid, tgt) => {
					if (!uci.get('firewall', sid)) uci.add('firewall', 'rule', sid);
					uci.set('firewall', sid, 'name', '家长控制-' + (r.name || r.ip));
					uci.set('firewall', sid, 'src', 'lan');
					uci.set('firewall', sid, 'src_ip', r.ip);
					uci.set('firewall', sid, 'dest', 'wan');
					uci.set('firewall', sid, 'proto', 'all');
					uci.set('firewall', sid, 'target', tgt);
				};
				common(mkSid, 'MARK');
				uci.set('firewall', mkSid, 'set_mark', r.mark);
				common(rjSid, 'REJECT');
			}
			return uci.save();
		}).then(() => uci.apply(120, false)).then(() => {
			document.getElementById('pc-result').innerHTML =
				'<div class="alert-message info"><h4>' + esc(T('已保存并应用，管控即时生效。', 'Saved and applied.')) + '</h4></div>';
		}).catch(e => td.toast(T('应用失败：', 'Apply failed: ') + (e && e.message ? e.message : e)));
		return sync;
	}
});
