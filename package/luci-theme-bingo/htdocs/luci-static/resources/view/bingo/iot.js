'use strict';
'require view';
'require ui';
'require uci';
'require rpc';
'require bingo.common as td';

/* 物联网页 —— 网络 → 物联网。
 * 在 2.4G radio 上挂独立 IoT AP（专用命名段 wifi_iot，与出厂 default_* 段互不影响）：
 * WPA2-PSK + HT20（物联网兼容），信道随 radio（出厂限 1/6/11）。
 * 默认无线页保持高速连接（default_* 段 HT40/80MHz），本页只管 IoT 专用网。
 * 开关 off = 删除 wifi_iot 段，还原 default 配置。 */

const T = td.T, esc = td.esc;
const SEC = 'wifi_iot';
const DEF_SSID = 'Openwrt-IoT', DEF_KEY = '12345678';

const callWlStatus = rpc.declare({
	object: 'network.wireless', method: 'status', expect: { '': {} }
});

return view.extend({
	load() {
		return Promise.all([
			L.resolveDefault(uci.load('wireless'), null),
			L.resolveDefault(callWlStatus(), {})
		]).then(([, st]) => {
			const s = uci.get('wireless', SEC) || {};
			const ifaces = [];
			for (const r in (st || {})) {
				const c = st[r] && st[r].config;
				for (const i of ((st[r] && st[r].interfaces) || [])) {
					ifaces.push({ ssid: (c && c.ssid) || '', up: !!(i && i.ifname && (st[r].up !== false)) });
					break;
				}
			}
			/* 2.4G radio（band 2g） */
			let r24 = null;
			for (const r of uci.sections('wireless', 'wifi-device')) {
				if (r.band == '2g') { r24 = r['.name']; break; }
			}
			return {
				on: !!uci.get('wireless', SEC),
				ssid: s.ssid || DEF_SSID,
				key: s.key || DEF_KEY,
				hidden: s.hidden == '1',
				offline: ifaces.length ? null : true
			};
		});
	},

	render(data) {
		const en = E('select', { id: 'iot-en', 'class': 'net-i' }, [
			E('option', { value: 'off' }, [T('关闭', 'Off')]),
			E('option', { value: 'on' }, [T('开启', 'On')])
		]);
		en.value = data.on ? 'on' : 'off';

		const fld = (id, label, value, type) =>
			E('div', { 'class': 'net-f' }, [
				E('label', { 'for': id }, [label]),
				E('input', { id: id, 'class': 'net-i', type: type || 'text', value: value || '' })
			]);
		const ssid = fld('iot-ssid', T('物联网 Wi-Fi 名称', 'IoT SSID'), data.ssid);
		const key = E('input', { id: 'iot-key', 'class': 'net-i', type: 'password', value: data.key });
		const hidden = E('select', { id: 'iot-hidden', 'class': 'net-i' }, [
			E('option', { value: '0' }, [T('广播 SSID', 'Broadcast')]),
			E('option', { value: '1' }, [T('隐藏 SSID', 'Hidden')])
		]);
		hidden.value = data.hidden ? '1' : '0';

		const st = E('div', { 'class': 'net-f' }, [
			E('label', {}, [T('连接状态', 'Status')]),
			E('span', { 'class': 'td-v6-val', id: 'iot-status' }, ['—'])
		]);

		const sync = () => {
			settingSec.style.display = (en.value == 'on') ? '' : 'none';
		};

		const settingSec = E('section', { 'class': 'td-card td-sect' }, [
			E('div', { 'class': 'td-head' }, [E('h2', {}, [T('物联网 Wi-Fi', 'IoT Wi-Fi')])]),
			E('div', { 'class': 'net-f' }, [E('label', { 'for': 'iot-ssid' }, [T('Wi-Fi 名称', 'SSID')]), ssid.querySelector('.net-i')]),
			E('div', { 'class': 'net-f' }, [E('label', { 'for': 'iot-key' }, [T('Wi-Fi 密码（8–63 位）', 'Key')]), key]),
			E('div', { 'class': 'net-f' }, [E('label', { 'for': 'iot-hidden' }, [T('SSID 广播', 'Broadcast')]), hidden])
		]);

		const applyBtn = E('button', { 'class': 'btn primary large', 'style': 'margin-top:14px' }, [T('保存并应用', 'Save and apply')]);
		applyBtn.addEventListener('click', ui.createHandlerFn(this, 'apply'));
		this._ctx = { en: en };
		en.addEventListener('change', sync);
		sync();

		return E('div', { 'class': 'td-iot' }, [
			E('div', { 'class': 'td-head' }, [
				E('h1', {}, [T('物联网', 'IoT')]),
				E('small', {}, [T('为智能设备提供专用 Wi-Fi（WPA2 + 20MHz 兼容模式），默认无线保持高速连接。', 'A dedicated IoT Wi-Fi (WPA2, 20MHz). The main Wi-Fi stays at full speed.')])
			]),
			E('section', { 'class': 'td-card td-sect' }, [
				E('div', { 'class': 'td-head' }, [E('h2', {}, [T('物联网功能', 'IoT support')])]),
				E('div', { 'class': 'net-f' }, [E('label', { 'for': 'iot-en' }, [T('物联网 Wi-Fi 开关', 'IoT Wi-Fi switch')]), en]),
				st
			]),
			settingSec,
			applyBtn,
			E('div', { id: 'iot-result' })
		]);
	},

	_report() {
		return new Promise(res => setTimeout(res, 8000)).then(() =>
			L.resolveDefault(callWlStatus(), {}).then(st => {
				const el = document.getElementById('iot-status');
				if (!el) return;
				let up = false;
				for (const r in st) {
					for (const i of (st[r].interfaces || []))
						if (i.section == SEC || (i.ifname || '').indexOf('iot') == 0) up = st[r].up !== false && !!(i.ifname);
				}
				el.textContent = up
					? T('已开启，等待智能设备连接。', 'On — waiting for IoT devices.')
					: T('已开启但未生效，请重试或检查固件无线驱动。', 'On but not up — retry or check the wireless driver.');
			}));
	},

	apply() {
		const on = this._ctx.en.value == 'on';
		if (on) {
			const ssid = document.getElementById('iot-ssid').value.trim();
			const key = document.getElementById('iot-key').value;
			if (!ssid) { td.toast(T('请填写 Wi-Fi 名称', 'Enter the SSID')); return; }
			if (!/^[A-Za-z0-9._\-]+$/.test(ssid))
				td.toast(T('建议使用字母数字组合，兼容性更好', 'Letters/digits only recommended for IoT'));
			if (key.length < 8 || key.length > 63) { td.toast(T('密码须为 8–63 位', 'Key must be 8-63 chars')); return; }
		}
		return uci.load('wireless').then(() => {
			let r24 = null;
			for (const r of uci.sections('wireless', 'wifi-device'))
				if (r.band == '2g') { r24 = r['.name']; break; }
			if (!r24) { td.toast(T('未找到 2.4G radio', 'No 2.4G radio found')); return; }

			if (on) {
				if (!uci.get('wireless', SEC)) uci.add('wireless', 'wifi-iface', SEC);
				uci.set('wireless', SEC, 'device', r24);
				uci.set('wireless', SEC, 'network', 'lan');
				uci.set('wireless', SEC, 'mode', 'ap');
				uci.set('wireless', SEC, 'ssid', document.getElementById('iot-ssid').value.trim());
				uci.set('wireless', SEC, 'encryption', 'psk2');
				uci.set('wireless', SEC, 'key', document.getElementById('iot-key').value);
				uci.set('wireless', SEC, 'hidden', document.getElementById('iot-hidden').value);
				uci.set('wireless', SEC, 'disabled', '0');
				/* IoT 兼容项：关闭 WMM 节能（uapsd），老设备握手更稳 */
				uci.set('wireless', SEC, 'wpa_disable_eapol_key_retries', '0');
			} else {
				uci.remove('wireless', SEC);
			}
			return uci.save().then(() => uci.apply(120, false)).then(() => {
				document.getElementById('iot-result').innerHTML =
					'<div class="alert-message info"><h4>' + esc(T('已保存，正在应用…', 'Saved, applying…')) + '</h4></div>';
				return this._report();
			}).catch(e => td.toast(T('应用失败：', 'Apply failed: ') + (e && e.message ? e.message : e)));
		});
	}
});
