'use strict';
'require view';
'require ui';
'require uci';
'require rpc';
'require bingo.common as td';

/* 访客网络页 —— Wi-Fi 组第三个子页。
 * 开启时创建：双频访客 AP（wifi_guest2g/wifi_guest5g，默认 Openwrt-Guest）+ 独立网段
 * network.guest 192.168.9.1/24 + DHCP(guest) + firewall zone guest
 * （input=reject, forward=reject → 仅可上外网，禁访内网）。关闭整段还原。
 * 与 Wi-Fi 页 default_* 段、物联网页 wifi_iot 段互不影响。 */

const T = td.T, esc = td.esc;
const SEC2 = 'wifi_guest2g', SEC5 = 'wifi_guest5g';
const callWlStatus = rpc.declare({ object: 'network.wireless', method: 'status', expect: { '': {} } });
const callExec = rpc.declare({ object: 'file', method: 'exec', params: ['command', 'params'], expect: {} });

function guest_on() { return !!(uci.get('wireless', SEC2) || uci.get('wireless', SEC5)); }

return view.extend({
	load() {
		return Promise.all([
			L.resolveDefault(uci.load('wireless'), null),
			L.resolveDefault(uci.load('network'), null),
			L.resolveDefault(uci.load('dhcp'), null),
			L.resolveDefault(uci.load('firewall'), null)
		]).then(() => {
			const s = uci.get('wireless', SEC2) || uci.get('wireless', SEC5) || {};
			return { on: guest_on(), ssid: s.ssid || 'Openwrt-Guest', key: s.key || '9876543210', hidden: s.hidden == '1' };
		});
	},

	render(data) {
		const en = E('select', { id: 'guest-en', 'class': 'net-i' }, [
			E('option', { value: 'off' }, [T('关闭', 'Off')]),
			E('option', { value: 'on' }, [T('开启', 'On')])
		]);
		en.value = data.on ? 'on' : 'off';
		const fld = (id, label, value) =>
			E('div', { 'class': 'net-f' }, [
				E('label', { 'for': id }, [label]),
				E('input', { id: id, 'class': 'net-i', value: value || '' })
			]);
		const hid = E('select', { id: 'guest-hidden', 'class': 'net-i' }, [
			E('option', { value: '0' }, [T('广播', 'Broadcast')]),
			E('option', { value: '1' }, [T('隐藏', 'Hidden')])
		]);
		hid.value = data.hidden ? '1' : '0';
		const st = E('div', { 'class': 'net-f' }, [
			E('label', {}, [T('连接状态', 'Status')]),
			E('span', { 'class': 'td-v6-val', id: 'guest-status' }, ['—'])
		]);

		const settingSec = E('section', { 'class': 'td-card td-sect' }, [
			E('div', { 'class': 'td-head' }, [E('h2', {}, [T('访客参数', 'Guest settings')])]),
			fld('guest-ssid', T('访客 Wi-Fi 名称', 'Guest SSID'), data.ssid),
			E('div', { 'class': 'net-f' }, [
				E('label', { 'for': 'guest-key' }, [T('访客 Wi-Fi 密码（8–63 位）', 'Guest key')]),
				E('input', { id: 'guest-key', 'class': 'net-i', type: 'password', value: data.key })
			]),
			E('div', { 'class': 'net-f' }, [E('label', { 'for': 'guest-hidden' }, [T('SSID 广播', 'Broadcast')]), hid])
		]);
		const sync = () => { settingSec.style.display = (en.value == 'on') ? '' : 'none'; };
		this._ctx = { en: en };
		en.addEventListener('change', sync); sync();

		const applyBtn = E('button', { 'class': 'btn primary large', 'style': 'margin-top:14px' }, [T('保存并应用', 'Save and apply')]);
		applyBtn.addEventListener('click', ui.createHandlerFn(this, 'apply'));

		return E('div', { 'class': 'td-guest' }, [
			E('div', { 'class': 'td-head' }, [
				E('h1', {}, [T('访客网络', 'Guest Network')]),
				E('small', {}, [T('为访客提供独立 Wi-Fi：可上外网，与您的内网（含共享文件/摄像头）完全隔离。', 'Guests can access the Internet only; your LAN is isolated.')])
			]),
			E('section', { 'class': 'td-card td-sect' }, [
				E('div', { 'class': 'td-head' }, [E('h2', {}, [T('访客网络功能', 'Guest network support')])]),
				E('div', { 'class': 'net-f' }, [E('label', { 'for': 'guest-en' }, [T('访客网络开关', 'Guest switch')]), en]),
				st
			]),
			settingSec, applyBtn,
			E('div', { id: 'guest-result' })
		]);
	},

	_report(on) {
		return new Promise(res => setTimeout(res, 8000)).then(() =>
			L.resolveDefault(callWlStatus(), {}).then(s => {
				const el = document.getElementById('guest-status');
				if (!el) return;
				let up = false;
				for (const r in s) for (const i of (s[r].interfaces || []))
					if (i.section == SEC2 || i.section == SEC5) up = up || (!!i.ifname && s[r].up !== false);
				el.textContent = up ? T('已开启，等待访客连接。', 'On — waiting for guests.') : T('未生效，请重试或检查无线驱动。', 'Not up — retry.');
			}));
	},

	apply() {
		const on = this._ctx.en.value == 'on';
		const ssid = document.getElementById('guest-ssid').value.trim();
		const key = document.getElementById('guest-key').value;
		const hidden = document.getElementById('guest-hidden').value;
		if (on) {
			if (!ssid) { td.toast(T('请填写访客 Wi-Fi 名称')); return; }
			if (key.length < 8 || key.length > 63) { td.toast(T('密码须为 8–63 位')); return; }
		}
		return uci.load(['wireless','network','dhcp','firewall']).then(() => {
			const mk = (sec, radio, band) => {
				if (!on) { uci.remove('wireless', sec); return; }
				if (!uci.get('wireless', sec)) uci.add('wireless', 'wifi-iface', sec);
				uci.set('wireless', sec, 'device', radio);
				uci.set('wireless', sec, 'network', 'guest');
				uci.set('wireless', sec, 'mode', 'ap');
				uci.set('wireless', sec, 'ssid', ssid);
				uci.set('wireless', sec, 'encryption', 'psk2');
				uci.set('wireless', sec, 'key', key);
				uci.set('wireless', sec, 'hidden', hidden);
				uci.set('wireless', sec, 'disabled', '0');
				uci.set('wireless', sec, 'isolate', '1');
			};
			let r24 = null, r5 = null;
			for (const r of uci.sections('wireless', 'wifi-device')) {
				if (r.band == '2g') r24 = r['.name'];
				if (r.band == '5g') r5 = r['.name'];
			}
			if (r24) mk(SEC2, r24, '2g');
			if (r5) mk(SEC5, r5, '5g');

			const net = uci.get('network', 'guest');
			if (on) {
				if (!net) uci.add('network', 'interface', 'guest');
				/* 独立 bridge 设备：无线重启/teardown 不影响 L3 接口（解决 guest up→down 循环） */
				if (!uci.get('network', 'brguest')) uci.add('network', 'device', 'brguest');
				uci.set('network', 'brguest', 'name', 'br-guest');
				uci.set('network', 'brguest', 'type', 'bridge');
				uci.set('network', 'guest', 'device', 'br-guest');
				uci.set('network', 'guest', 'proto', 'static');
				uci.set('network', 'guest', 'ipaddr', '192.168.9.1');
				uci.set('network', 'guest', 'netmask', '255.255.255.0');
				if (!uci.get('dhcp', 'guest')) uci.add('dhcp', 'dhcp', 'guest');
				uci.set('dhcp', 'guest', 'interface', 'guest');
				uci.set('dhcp', 'guest', 'start', '100');
				uci.set('dhcp', 'guest', 'limit', '100');
				uci.set('dhcp', 'guest', 'leasetime', '2h');
				if (!uci.get('firewall', 'guest')) uci.add('firewall', 'zone', 'guest');
				uci.set('firewall', 'guest', 'name', 'guest');
				uci.set('firewall', 'guest', 'input', 'reject');
				uci.set('firewall', 'guest', 'forward', 'reject');
				uci.set('firewall', 'guest', 'output', 'accept');
				uci.set('firewall', 'guest', 'network', 'guest');
				if (!uci.get('firewall', 'fwd_guest')) uci.add('firewall', 'forwarding', 'fwd_guest');
				uci.set('firewall', 'fwd_guest', 'src', 'guest');
				uci.set('firewall', 'fwd_guest', 'dest', 'wan');
			} else {
				if (net) uci.remove('network', 'guest');
				uci.remove('network', 'brguest');
				uci.remove('dhcp', 'guest');
				uci.remove('firewall', 'guest');
				uci.remove('firewall', 'fwd_guest');
			}
			return uci.save().then(() => uci.apply(120, false)).then(() => {
				/* fw4 reload 不回收已删 zone 的 nft 链：15s 后 restart 清理运行态 */
				window.setTimeout(() => { L.resolveDefault(callExec('/etc/init.d/firewall', ['restart']), null); }, 15000);
				/* netifd 同批 apply 时 guest 接口可能被无线重启禁掉：15s/40s 两次 ifup 兜底 */
				window.setTimeout(() => { L.resolveDefault(callExec('/sbin/ifup', ['guest']), null); }, 15000);
				window.setTimeout(() => { L.resolveDefault(callExec('/sbin/ifup', ['guest']), null); }, 40000);
				document.getElementById('guest-result').innerHTML =
					'<div class="alert-message info"><h4>' + esc(T('已保存，正在应用…', 'Saved, applying…')) + '</h4></div>';
				return this._report(on);
			}).catch(e => td.toast(T('应用失败：', 'Apply failed: ') + (e && e.message ? e.message : e)));
		});
	}
});
