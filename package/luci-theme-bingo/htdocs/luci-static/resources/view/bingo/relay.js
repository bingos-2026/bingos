'use strict';
'require view';
'require ui';
'require uci';
'require rpc';
'require bingo.common as td';

/* 中继页 —— Wi-Fi 组第二个子页（Wi-Fi 之后）。
 * 三种模式（netifd 原生 STA+AP，无 relayd 依赖）：
 *  1) 无线中继（推荐）：5G STA 回传 + 2.4G AP 放大（不同频段，稳定）
 *  2) 同频放大：2.4G STA + 2.4G AP（同频，覆盖近处，速率减半）
 *  3) WDS 桥接：5G STA(wds=1) 回传 + 2.4G AP，与上游 AP 同品牌 WDS 兼容最佳
 * 具名段 wifi_relay_sta / wifi_relay_ap，关闭整段还原，不影响其它无线段。 */

const T = td.T, esc = td.esc;
const STA = 'wifi_relay_sta', AP = 'wifi_relay_ap';
const callWlStatus = rpc.declare({ object: 'network.wireless', method: 'status', expect: { '': {} } });
const callAssoc = rpc.declare({ object: 'iwinfo', method: 'assoclist', params: ['device'], expect: { results: [] } });

function radios() {
	const m = {};
	for (const r of uci.sections('wireless', 'wifi-device'))
		if (r.band == '2g') m['2g'] = r['.name'];
		else if (r.band == '5g') m['5g'] = r['.name'];
	return m;
}
function relay_on() { return !!uci.get('wireless', STA); }

const MODES = [
	{ v: 'relay', t: '无线中继（推荐，5G 回传 2.4G 放大）' },
	{ v: 'wds',   t: 'WDS 桥接（需上游支持 WDS）' }
];

return view.extend({
	load() {
		return Promise.all([
			L.resolveDefault(uci.load('wireless'), null),
			L.resolveDefault(uci.load('network'), null),
			L.resolveDefault(uci.load('firewall'), null)
		]).then(() => {
			const s = uci.get('wireless', STA) || {};
			const a = uci.get('wireless', AP) || {};
			return {
				on: relay_on(),
				mode: s.relay_mode || 'relay',
				upSsid: s.ssid || '', upKey: s.key || '',
				apSsid: a.ssid || 'Openwrt-Relay', apKey: a.key || '9876543210'
			};
		});
	},

	render(data) {
		const en = E('select', { id: 'rl-en', 'class': 'net-i' }, [
			E('option', { value: 'off' }, [T('关闭', 'Off')]),
			E('option', { value: 'on' }, [T('开启', 'On')])
		]);
		en.value = data.on ? 'on' : 'off';
		const mode = E('select', { id: 'rl-mode', 'class': 'net-i' }, MODES.map(m => E('option', { value: m.v }, [T(m.t)])));
		mode.value = data.mode;
		const fld = (id, label, value, type) =>
			E('div', { 'class': 'net-f' }, [
				E('label', { 'for': id }, [label]),
				E('input', { id: id, 'class': 'net-i', type: type || 'text', value: value || '' })
			]);
		const st = E('div', { 'class': 'net-f' }, [
			E('label', {}, [T('连接状态', 'Status')]),
			E('span', { 'class': 'td-v6-val', id: 'rl-status' }, ['—'])
		]);
		const settingSec = E('section', { 'class': 'td-card td-sect' }, [
			E('div', { 'class': 'td-head' }, [E('h2', {}, [T('中继参数', 'Relay settings')])]),
			E('div', { 'class': 'net-f' }, [E('label', { 'for': 'rl-mode' }, [T('中继模式', 'Mode')]), mode]),
			fld('rl-up', T('上游 Wi-Fi 名称', 'Upstream SSID'), data.upSsid),
			E('div', { 'class': 'net-f' }, [
				E('label', { 'for': 'rl-upk' }, [T('上游 Wi-Fi 密码', 'Upstream key')]),
				E('input', { id: 'rl-upk', 'class': 'net-i', type: 'password', value: data.upKey })
			]),
			fld('rl-ap', T('放大后 Wi-Fi 名称', 'Relayed SSID'), data.apSsid),
			E('div', { 'class': 'net-f' }, [
				E('label', { 'for': 'rl-apk' }, [T('放大后 Wi-Fi 密码', 'Relayed key')]),
				E('input', { id: 'rl-apk', 'class': 'net-i', type: 'password', value: data.apKey })
			])
		]);
		const sync = () => { settingSec.style.display = (en.value == 'on') ? '' : 'none'; };
		this._ctx = { en: en, mode: mode };
		en.addEventListener('change', sync); sync();

		const applyBtn = E('button', { 'class': 'btn primary large', 'style': 'margin-top:14px' }, [T('保存并应用', 'Save and apply')]);
		applyBtn.addEventListener('click', ui.createHandlerFn(this, 'apply'));

		return E('div', { 'class': 'td-relay' }, [
			E('div', { 'class': 'td-head' }, [
				E('h1', {}, [T('中继', 'Relay')]),
				E('small', {}, [T('把现有 Wi-Fi 信号放大扩展。推荐无线中继：5G 回传、2.4G 放大，速度与稳定性兼得。', 'Extend an existing Wi-Fi. Recommended: 5G backhaul + 2.4G relay.')])
			]),
			E('section', { 'class': 'td-card td-sect' }, [
				E('div', { 'class': 'td-head' }, [E('h2', {}, [T('中继功能', 'Relay support')])]),
				E('div', { 'class': 'net-f' }, [E('label', { 'for': 'rl-en' }, [T('中继开关', 'Relay switch')]), en]),
				st
			]),
			settingSec, applyBtn,
			E('div', { id: 'rl-result' })
		]);
	},

	async _report() {
		return new Promise(res => setTimeout(res, 8000)).then(() =>
			L.resolveDefault(callWlStatus(), {}).then(async s => {
				const el = document.getElementById('rl-status');
				if (!el) return;
				let staIf = '';
				for (const r in s) for (const i of (s[r].interfaces || []))
					if (i.section == STA && (i.config || {}).mode == 'sta') staIf = i.ifname || '';
				let sta = false;
				if (staIf) {
					const al = await L.resolveDefault(callAssoc(staIf), []);
					sta = (al || []).length > 0;
				}
				el.textContent = sta ? T('已连接上游，正在放大信号。', 'Connected to upstream.') : T('未连上上游，请检查名称/密码。', 'Not connected — check SSID/key.');
			}));
	},

	apply() {
		const on = this._ctx.en.value == 'on';
		const md = this._ctx.mode.value;
		const up = document.getElementById('rl-up').value.trim();
		const upk = document.getElementById('rl-upk').value;
		const ap = document.getElementById('rl-ap').value.trim();
		const apk = document.getElementById('rl-apk').value;
		if (on) {
			if (!up) { td.toast(T('请填写上游 Wi-Fi 名称')); return; }
			if (!upk) { td.toast(T('请填写上游 Wi-Fi 密码')); return; }
			if (!ap) { td.toast(T('请填写放大后 Wi-Fi 名称')); return; }
			if (apk.length < 8 || apk.length > 63) { td.toast(T('放大后 Wi-Fi 密码须为 8–63 位')); return; }
		}
		return Promise.all([
			L.resolveDefault(uci.load('wireless'), null),
			L.resolveDefault(uci.load('network'), null),
			L.resolveDefault(uci.load('firewall'), null)
		]).then(() => {
			const rd = radios();
			const back = rd['5g'];
			const ampl = rd['2g'];
			if (!back || !ampl) { td.toast(T('无线频段缺失，无法配置中继')); return; }
			/* 中继 WWAN：STA 独立网段 + NAT（4addr 依赖上游，普通路由器不支持；
			 * relay 模式走 routed repeater，wds 模式仍桥接 lan） */
			const WWAN = 'relay_wwan', ZWAN = 'relaywwan', FWD = 'fwd_relaywwan';
			const setupWwan = (net, zone, fwd) => {
				if (!uci.get('network', net)) uci.add('network', 'interface', net);
				uci.set('network', net, 'proto', 'dhcp');
				uci.set('network', net, 'device', '');
				if (!uci.get('firewall', zone)) uci.add('firewall', 'zone', zone);
				uci.set('firewall', zone, 'name', 'relaywwan');
				uci.set('firewall', zone, 'network', net);
				uci.set('firewall', zone, 'input', 'reject');
				uci.set('firewall', zone, 'forward', 'reject');
				uci.set('firewall', zone, 'output', 'accept');
				uci.set('firewall', zone, 'masq', '1');
				uci.set('firewall', zone, 'mtu_fix', '1');
				if (!uci.get('firewall', fwd)) uci.add('firewall', 'forwarding', fwd);
				uci.set('firewall', fwd, 'src', 'lan');
				uci.set('firewall', fwd, 'dest', 'relaywwan');
			};
			const cleanWwan = (net, zone, fwd) => {
				uci.remove('network', net);
				uci.remove('firewall', zone);
				uci.remove('firewall', fwd);
			};
			if (on) {
				if (!uci.get('wireless', STA)) uci.add('wireless', 'wifi-iface', STA);
				uci.set('wireless', STA, 'device', back);
				uci.set('wireless', STA, 'mode', 'sta');
				uci.set('wireless', STA, 'ssid', up);
				uci.set('wireless', STA, 'encryption', 'psk2');
				uci.set('wireless', STA, 'key', upk);
				uci.set('wireless', STA, 'relay_mode', md);
				if (md == 'wds') {
					uci.set('wireless', STA, 'network', 'lan');
					uci.set('wireless', STA, 'wds', '1');
				} else {
					uci.unset('wireless', STA, 'wds');
					uci.set('wireless', STA, 'network', WWAN);
					setupWwan(WWAN, ZWAN, FWD);
				}
				if (!uci.get('wireless', AP)) uci.add('wireless', 'wifi-iface', AP);
				uci.set('wireless', AP, 'device', ampl);
				uci.set('wireless', AP, 'network', 'lan');
				uci.set('wireless', AP, 'mode', 'ap');
				uci.set('wireless', AP, 'ssid', ap);
				uci.set('wireless', AP, 'encryption', 'psk2');
				uci.set('wireless', AP, 'key', apk);
				uci.set('wireless', AP, 'disabled', '0');
			} else {
				uci.remove('wireless', STA);
				uci.remove('wireless', AP);
				cleanWwan(WWAN, ZWAN, FWD);
			}
			return uci.save().then(() => uci.apply(120, false)).then(() => {
				/* fw4 reload 不会回收已删 zone 的 nft 链：12s 后 restart 防火墙清理运行态 */
				window.setTimeout(() => { L.resolveDefault(callExec('/etc/init.d/firewall', ['restart']), null); }, 12000);
				document.getElementById('rl-result').innerHTML =
					'<div class="alert-message info"><h4>' + esc(T('已保存，正在应用…', 'Saved, applying…')) + '</h4></div>';
				if (on) return this._report();
			}).catch(e => td.toast(T('应用失败：', 'Apply failed: ') + (e && e.message ? e.message : e)));
		});
	}
});
