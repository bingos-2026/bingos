'use strict';
'require view';
'require ui';
'require uci';
'require rpc';
'require bingo.common as td';

/* Wi-Fi 页 —— 网络 → Wi-Fi（替代原生无线页），竞品版式（TP-Link 版式 + 小米交互）：
 * 总开关 → 2.4G/5G 两卡片（SSID/密码/隐藏）→ 高级设置折叠区（信道/带宽/功率）。
 * 双频合一：on 时 5G 卡片隐藏，两频段同 SSID/密码；off 时分别设置。
 * 5G 引导：双频合一开启时顶部提示条引导终端优先连 5G。
 * 只改写 config_generate 生成的 default_radio* 段（r39 教训：不新建段）。
 * IoT 专用网见 物联网 页（wifi_iot 段），与本页互不影响。 */

const T = td.T, esc = td.esc;
const callWlStatus = rpc.declare({ object: 'network.wireless', method: 'status', expect: { '': {} } });

const BANDS = [
	{ key: '2g',  title: '2.4G', chans: ['auto', '1', '6', '11'],      bw: ['HT20', 'HT40'],  defChan: 'auto',  defBw: 'HT40',  pw: { eco: 13, bal: 20, wall: 23 } },
	{ key: '5g',  title: '5G',   chans: ['auto', '36', '44', '149', '157'], bw: ['HE80', 'HT40'],    defChan: 'auto',  defBw: 'HT80',  pw: { eco: 13, bal: 20, wall: 23 } }
];

return view.extend({
	load() {
		return Promise.all([
			L.resolveDefault(uci.load('wireless'), null),
			L.resolveDefault(callWlStatus(), {})
		]).then(([, st]) => {
			const bands = [];
			for (const b of BANDS) {
				let radio = null;
				for (const r of uci.sections('wireless', 'wifi-device'))
					if (r.band == b.key) { radio = r; break; }
				if (!radio) continue;
				const rn = radio['.name'];
				let iface = null;
				for (const i of uci.sections('wireless', 'wifi-iface'))
					if (i.device == rn) { iface = i; break; }
				const cfg = (st[rn] && st[rn].config) || {};
				bands.push({
					b: b, radio: rn, iface: iface ? iface['.name'] : null,
					ssid: (iface && iface.ssid) || (cfg.ssid || ''),
					key: (iface && iface.key) || (cfg.key || ''),
					hidden: (iface && iface.hidden == '1'),
					chan: (radio.channel != null) ? String(radio.channel) : (radio.channel === undefined ? b.defChan : 'auto'),
					bw: (radio.htmode || b.defBw),
					pw: radio.txpower || ''
				});
			}
			const sid2 = bands.find(x => x.b.key == '2g');
			const sid5 = bands.find(x => x.b.key == '5g');
			return {
				bands: bands,
				mainOff: bands.every(x => (st[x.radio] && st[x.radio].config && st[x.radio].config.disabled == '1') || st[x.radio].up === false),
				merge: !!(sid2 && sid5 && sid2.ssid && sid2.ssid === sid5.ssid && sid2.key === sid5.key)
			};
		});
	},

	render(data) {
		const st = E('div', { 'class': 'net-f' }, [
			E('label', {}, [T('连接状态', 'Status')]),
			E('span', { 'class': 'td-v6-val', id: 'wifi-status' }, ['—'])
		]);
		const en = E('select', { id: 'wifi-en', 'class': 'net-i' }, [
			E('option', { value: 'on' }, [T('开启', 'On')]),
			E('option', { value: 'off' }, [T('关闭', 'Off')])
		]);
		en.value = data.mainOff ? 'off' : 'on';

		const mg = E('select', { id: 'wifi-merge', 'class': 'net-i' }, [
			E('option', { value: 'off' }, [T('分开设置（各自名称/密码）', 'Separate SSIDs')]),
			E('option', { value: 'on' }, [T('双频合一（同一名称/密码）', 'Same SSID for both bands')])
		]);
		mg.value = data.merge ? 'on' : 'off';

		const guide = E('div', { 'class': 'alert-message info', id: 'wifi-guide' }, [
			E('h4', {}, [T('5G 引导：同一名称下，手机/笔记本会自动优选 5G 频段；仅IoT、远距离设备建议留在 2.4G。', 'Same SSID: devices auto-prefer 5G. Keep 2.4G for IoT or far-end devices only.')])
		]);

		const cards = [];
		this._ctx = { en: en, mg: mg, bands: [] };
		for (const d of data.bands) {
			const b = d.b;
			const ssidI = E('input', { 'class': 'net-i', value: d.ssid });
			const keyI = E('input', { 'class': 'net-i', type: 'password', value: d.key });
			const hidS = E('select', { 'class': 'net-i' }, [
				E('option', { value: '0' }, [T('广播', 'Broadcast')]),
				E('option', { value: '1' }, [T('隐藏', 'Hidden')])]);
			hidS.value = d.hidden ? '1' : '0';
			const chanS = E('select', { 'class': 'net-i' },
				b.chans.map(c => E('option', { value: c, selected: d.chan == c ? '' : null },
					[c == 'auto' ? T('自动', 'Auto') : '信道 ' + c])));
			chanS.value = d.chan;
			const bwS = E('select', { 'class': 'net-i' },
				b.bw.map(w => E('option', { value: w, selected: d.bw == w ? '' : null }, [w == 'HT40' ? '40MHz' : '80MHz'])));
			bwS.value = d.bw;
			const pwS = E('select', { 'class': 'net-i' }, [
				E('option', { value: '' }, [T('均衡（默认）', 'Balanced (default)')]),
				E('option', { value: String(b.pw.eco) }, [T('节能', 'Eco')]),
				E('option', { value: String(b.pw.wall) }, [T('穿墙', 'Wall-piercing')])
			]);
			pwS.value = d.pw;

			const adv = E('div', { style: 'display:none;margin-top:6px' }, [
				E('div', { 'class': 'net-f' }, [E('label', {}, [T('信道', 'Channel')]), chanS]),
				E('div', { 'class': 'net-f' }, [E('label', {}, [T('带宽', 'Bandwidth')]), bwS]),
				E('div', { 'class': 'net-f' }, [E('label', {}, [T('功率', 'Tx power')]), pwS])
			]);
			const advBtn = E('button', { 'class': 'btn small' }, [T('▸ 高级设置', 'Advanced')]);
			advBtn.addEventListener('click', () => {
				const show = adv.style.display == 'none';
				adv.style.display = show ? '' : 'none';
				advBtn.textContent = show ? T('▾ 高级设置', 'Advanced') : T('▸ 高级设置', 'Advanced');
			});

			cards.push(E('section', { 'class': 'td-card td-sect wifi-band', 'data-band': b.key }, [
				E('div', { 'class': 'td-head' }, [E('h2', {}, [b.title])]),
				E('div', { 'class': 'net-f' }, [E('label', {}, [T('Wi-Fi 名称', 'SSID')]), ssidI]),
				E('div', { 'class': 'net-f' }, [E('label', {}, [T('Wi-Fi 密码', 'Key')]), keyI]),
				E('div', { 'class': 'net-f' }, [E('label', {}, [T('SSID 广播', 'Broadcast')]), hidS]),
				advBtn, adv
			]));
			this._ctx.bands.push({ b: b, radio: d.radio, iface: d.iface, ssidI: ssidI, keyI: keyI, hidS: hidS, chanS: chanS, bwS: bwS, pwS: pwS, card: cards[cards.length - 1] });
		}

		const setting = E('div', { id: 'wifi-setting' }, [mg, guide, ...cards]);
		const sync = () => {
			const on = en.value == 'on';
			setting.style.display = on ? '' : 'none';
			if (on) {
				guide.style.display = (mg.value == 'on') ? '' : 'none';
				const c5 = this._ctx.bands.find(x => x.b.key == '5g');
				if (c5) c5.card.style.display = (mg.value == 'on') ? 'none' : '';
			}
		};
		en.addEventListener('change', sync);
		mg.addEventListener('change', sync);
		sync();

		const applyBtn = E('button', { 'class': 'btn primary large', 'style': 'margin-top:14px' }, [T('保存并应用', 'Save and apply')]);
		applyBtn.addEventListener('click', ui.createHandlerFn(this, 'apply'));

		return E('div', { 'class': 'td-wifi' }, [
			E('div', { 'class': 'td-head' }, [
				E('h1', {}, [T('Wi-Fi', 'Wi-Fi')]),
				E('small', {}, [T('Wi-Fi 名称与密码，高级参数按需调整。', 'Wi-Fi names and passwords; advanced options optional.')])
			]),
			E('section', { 'class': 'td-card td-sect' }, [
				E('div', { 'class': 'td-head' }, [E('h2', {}, [T('Wi-Fi 功能', 'Wi-Fi support')])]),
				E('div', { 'class': 'net-f' }, [E('label', { 'for': 'wifi-en' }, [T('Wi-Fi 开关', 'Wi-Fi switch')]), en]),
				st
			]),
			setting,
			applyBtn,
			E('div', { id: 'wifi-result' })
		]);
	},

	_report() {
		return new Promise(res => setTimeout(res, 8000)).then(() =>
			L.resolveDefault(callWlStatus(), {}).then(s => {
				const el = document.getElementById('wifi-status');
				if (!el) return;
				let up = 0, tot = 0;
				for (const r in s) { if (r.indexOf('radio') != 0) continue; tot++; if (s[r].up !== false) up++; }
				el.textContent = tot ? (up ? T('%s/%s 个频段已开启', '%s/%s radios up').replace('%s', up).replace('%s', tot) : T('未开启', 'Off')) : T('未检测到无线', 'No radio');
			}));
	},

	apply() {
		const on = this._ctx.en.value == 'on';
		const merge = this._ctx.mg.value == 'on';
		const bands = this._ctx.bands;
		if (on) {
			for (const x of (merge ? bands.filter(b => b.b.key == '2g') : bands)) {
				if (!x.ssidI.value.trim()) { td.toast(T('请填写 %s Wi-Fi 名称').replace('%s', x.b.title)); return; }
				if (x.keyI.value.length < 8 || x.keyI.value.length > 63) { td.toast(T('Wi-Fi 密码须为 8–63 位')); return; }
			}
		}
		return uci.load('wireless').then(() => {
			for (const r of uci.sections('wireless', 'wifi-device'))
				uci.set('wireless', r['.name'], 'disabled', on ? '0' : '1');
			for (const x of bands) {
				if (!x.iface) continue;
				if (merge && x.b.key == '5g') {
					const g = bands.find(b => b.b.key == '2g');
					uci.set('wireless', x.iface, 'ssid', g.ssidI.value.trim());
					uci.set('wireless', x.iface, 'key', g.keyI.value);
					uci.set('wireless', x.iface, 'encryption', 'psk2');
				} else {
					uci.set('wireless', x.iface, 'ssid', x.ssidI.value.trim());
					uci.set('wireless', x.iface, 'key', x.keyI.value);
					uci.set('wireless', x.iface, 'encryption', 'psk2');
					uci.set('wireless', x.iface, 'hidden', x.hidS.value);
					uci.set('wireless', x.radio, 'channel', x.chanS.value);
					uci.set('wireless', x.radio, 'htmode', x.bwS.value);
					if (x.pwS.value) uci.set('wireless', x.radio, 'txpower', x.pwS.value);
					else uci.unset('wireless', x.radio, 'txpower');
				}
			}
			return uci.save().then(() => uci.apply(120, false)).then(() => {
				document.getElementById('wifi-result').innerHTML =
					'<div class="alert-message info"><h4>' + esc(T('已保存，正在应用…', 'Saved, applying…')) + '</h4></div>';
				return this._report();
			}).catch(e => td.toast(T('应用失败：', 'Apply failed: ') + (e && e.message ? e.message : e)));
		});
	}
});
