'use strict';
'require view';
'require ui';
'require uci';
'require rpc';
'require bingo.common as td';

/* VPN 客户端：开关 + 类型选择（PPTP/L2TP/WireGuard）+ 按模式参数 —— 网络 → VPN。
 * 参照 TP-Link/ASUS VPN 客户端页：模式切换显隐对应参数，支持"全局代理"（默认路由走 VPN）。
 * 底层：独立 network.vpn 接口（proto=pptp/l2tp/wireguard），加入 firewall wan zone（NAT 覆盖）；
 * WireGuard peers 写 wireguard_vpn 段（route_allowed_ips 开启）。
 * 全局代理=把 wan metric 提到 30，VPN 路由优先生效；关闭时还原 wan metric 10。
 * 应用走 LuCI 原生 uci 管道：uci.add/set/unset → save → apply(120, false)。 */

const T = td.T, esc = td.esc;

const callVpnStatus = rpc.declare({
	object: 'network.interface.vpn', method: 'status', expect: { '': {} }
});

function asList(v) {
	if (Array.isArray(v)) return v.slice();
	return String(v || '').trim() ? String(v).trim().split(/\s+/) : [];
}

return view.extend({
	load() {
		return L.resolveDefault(uci.load(['network', 'firewall']), null).then(() => {
			const vpn = uci.get('network', 'vpn') || {};
			const peer = (uci.sections('network', 'wireguard_vpn') || [])[0] || {};
			/* 类型回显：vpn 段的 proto；未配置则当前无 VPN */
			const mode = ['pptp', 'l2tp', 'wireguard'].indexOf(vpn.proto) > -1 ? vpn.proto : '';
			const wanZone = (uci.sections('firewall', 'zone') || []).find(z =>
				z.name == 'wan' && asList(z.network).indexOf('vpn') > -1);
			return {
				mode: mode,
				vpn: vpn,
				peer: peer,
				enabled: !!mode,
				global: uci.get('network', 'wan', 'metric') == '30' && !!wanZone,
				/* 全局代理的还原值记录（首次使用前 wan metric 应为 10） */
				wanMetric: uci.get('network', 'wan', 'metric') || '10'
			};
		});
	},

	render(data) {
		const mkSel = (id, cur, items) => {
			const s = E('select', { id: id, 'class': 'net-i' },
				items.map(it => E('option', { value: it[0] }, [it[1]])));
			s.value = cur;
			return s;
		};
		const fld = (id, label, value, placeholder, type) =>
			E('div', { 'class': 'net-f' }, [
				E('label', { 'for': id }, [label]),
				E('input', { id: id, 'class': 'net-i', type: type || 'text', value: value || '', placeholder: placeholder || '' })
			]);
		const kv = (label, value) =>
			E('div', { 'class': 'net-f' }, [
				E('label', {}, [label]),
				E('span', { 'class': 'td-v6-val' }, [value || '—'])
			]);

		const enSel = mkSel('vpn-en', data.enabled ? 'on' : 'off', [
			[ 'on', T('开启', 'On') ],
			[ 'off', T('关闭', 'Off') ]
		]);
		const modeSel = mkSel('vpn-mode', data.mode || 'pptp', [
			[ 'pptp', 'PPTP' ],
			[ 'l2tp', 'L2TP' ],
			[ 'wireguard', 'WireGuard' ]
		]);
		const gSel = mkSel('vpn-global', data.global ? 'on' : 'off', [
			[ 'on', T('全局代理（默认路由走 VPN）', 'Global (default route via VPN)') ],
			[ 'off', T('仅接口路由', 'Interface routes only') ]
		]);

		/* ---- PPTP / L2TP 公用：服务器 + 账号密码 ---- */
		const srv = fld('vpn-server', T('服务器地址', 'Server address'), data.vpn.server || '', 'vpn.example.com:1723');
		const user = fld('vpn-user', T('用户名', 'Username'), data.vpn.username || '', '');
		const pass = fld('vpn-pass', T('密码', 'Password'), data.vpn.password || '', '', 'password');
		const pppGrp = E('div', { 'class': 'net-grp' }, [ srv, user, pass ]);

		/* ---- WireGuard ---- */
		const wgGrp = E('div', { 'class': 'net-grp' }, [
			fld('vpn-wg-key', T('本端私钥', 'Local private key'), data.vpn.private_key || '', T('Base64 私钥', 'Base64 private key')),
			fld('vpn-wg-addr', T('本端地址', 'Local address'), (asList(data.vpn.address)[0]) || '', '10.8.0.2/24'),
			fld('vpn-wg-pub', T('对端公钥', 'Peer public key'), data.peer.public_key || '', T('Base64 公钥', 'Base64 public key')),
			fld('vpn-wg-ep', T('对端 Endpoint', 'Peer endpoint'), (data.peer.endpoint_host || '') + ((data.peer.endpoint_port && data.peer.endpoint_port != '51820') ? ':' + data.peer.endpoint_port : ''), 'vpn.example.com:51820'),
			fld('vpn-wg-allow', T('允许的网段', 'Allowed IPs'), (asList(data.peer.allowed_ips)[0]) || '0.0.0.0/0', '0.0.0.0/0')
		]);

		const vpnSt = E('div', { 'class': 'net-f' }, [
			E('label', {}, [T('连接状态', 'Connection status')]),
			E('span', { 'class': 'td-v6-val', id: 'vpn-status-val' }, ['—'])
		]);

		const settingSec = E('section', { 'class': 'td-card td-sect' }, [
			E('div', { 'class': 'td-head' }, [E('h2', {}, [T('VPN 设置', 'VPN settings')])]),
			E('div', { 'class': 'net-f' }, [E('label', { 'for': 'vpn-mode' }, [T('VPN 类型', 'VPN type')]), modeSel]),
			pppGrp, wgGrp,
			E('div', { 'class': 'net-f' }, [E('label', { 'for': 'vpn-global' }, [T('代理范围', 'Routing scope')]), gSel])
		]);

		/* ---- 条件显隐 ---- */
		const sync = () => {
			const on = enSel.value == 'on';
			settingSec.style.display = on ? '' : 'none';
			if (on) {
				pppGrp.style.display = (modeSel.value == 'wireguard') ? 'none' : '';
				wgGrp.style.display = (modeSel.value == 'wireguard') ? '' : 'none';
			}
		};
		enSel.addEventListener('change', sync);
		modeSel.addEventListener('change', sync);
		sync();

		const applyBtn = E('button', { 'class': 'btn primary large', 'style': 'margin-top:14px' },
			[T('保存并应用', 'Save and apply')]);
		applyBtn.addEventListener('click', ui.createHandlerFn(this, 'apply'));
		this._ctx = { enSel: enSel, wanMetric: data.wanMetric };

		return E('div', { 'class': 'td-vpn' }, [
			E('div', { 'class': 'td-head' }, [
				E('h1', {}, [T('VPN', 'VPN')]),
				E('small', {}, [T('VPN 客户端：PPTP / L2TP / WireGuard。', 'VPN client: PPTP / L2TP / WireGuard.')])
			]),
			E('section', { 'class': 'td-card td-sect' }, [
				E('div', { 'class': 'td-head' }, [E('h2', {}, [T('VPN 功能', 'VPN support')])]),
				E('div', { 'class': 'net-f' }, [E('label', { 'for': 'vpn-en' }, [T('VPN 开关', 'VPN switch')]), enSel]),
				vpnSt
			]),
			settingSec,
			applyBtn,
			E('div', { id: 'vpn-result' })
		]);
	},

	_report() {
		return new Promise(res => setTimeout(res, 8000)).then(() =>
			L.resolveDefault(callVpnStatus(), {}).then(s => {
				const el = document.getElementById('vpn-status-val');
				if (el) el.textContent = (s && s.up)
					? T('已连接（%s）', 'Connected (%s)').replace('%s', s.l3_device || 'vpn')
					: T('未连接：请核对服务器地址与账号，或服务器暂不可达。', 'Not connected: check server address/credentials or reachability.');
			}));
	},

	apply() {
		const on = (this._ctx.enSel.value == 'on');
		const mode = document.getElementById('vpn-mode').value;
		const global = document.getElementById('vpn-global').value == 'on';
		const val = id => document.getElementById(id).value.trim();

		if (on) {
			if (mode == 'wireguard') {
				if (!val('vpn-wg-key') || !val('vpn-wg-pub') || !val('vpn-wg-ep')) {
					td.toast(T('WireGuard 参数不完整（私钥/对端公钥/Endpoint）', 'WireGuard params incomplete (private key / peer key / endpoint)'));
					return;
				}
			} else if (!val('vpn-server') || !val('vpn-user') || !val('vpn-pass')) {
				td.toast(T('请填写服务器地址、用户名和密码', 'Fill server address, username and password'));
				return;
			}
		}

		return uci.load(['network', 'firewall']).then(() => {
			/* firewall wan zone 加/移 vpn（list 追加=读整表 concat 重写） */
			const zones = uci.sections('firewall', 'zone');
			const zWan = zones.find(z => z.name == 'wan');
			if (zWan) {
				const nets = asList(zWan.network);
				const newList = on ? nets.concat(nets.indexOf('vpn') < 0 ? ['vpn'] : [])
					: nets.filter(n => n != 'vpn');
				uci.set('firewall', zWan['.name'], 'network', newList);
			}

			if (on) {
				if (!uci.get('network', 'vpn')) uci.add('network', 'interface', 'vpn');
				uci.set('network', 'vpn', 'proto', mode);
				/* 切协议清理不相关字段 */
				for (const o of ['server', 'username', 'password', 'private_key', 'address']) uci.unset('network', 'vpn', o);
				if (mode == 'wireguard') {
					uci.set('network', 'vpn', 'private_key', val('vpn-wg-key'));
					uci.set('network', 'vpn', 'address', [ val('vpn-wg-addr') || '10.8.0.2/24' ]);
					const ep = val('vpn-wg-ep').split(':');
					const host = ep[0], port = (ep.length > 1 && /^\d+$/.test(ep[1])) ? ep[1] : '51820';
					for (const s of uci.sections('network', 'wireguard_vpn')) uci.remove('network', s['.name']);
					const sid = uci.add('network', 'wireguard_vpn');
					uci.set('network', sid, 'public_key', val('vpn-wg-pub'));
					uci.set('network', sid, 'allowed_ips', [ val('vpn-wg-allow') || '0.0.0.0/0' ]);
					uci.set('network', sid, 'endpoint_host', host);
					uci.set('network', sid, 'endpoint_port', port);
					uci.set('network', sid, 'persistent_keepalive', '25');
					uci.set('network', sid, 'route_allowed_ips', '1');
				} else {
					uci.set('network', 'vpn', 'server', val('vpn-server'));
					uci.set('network', 'vpn', 'username', val('vpn-user'));
					uci.set('network', 'vpn', 'password', val('vpn-pass'));
				}
				/* 全局代理：wan metric 提到 30；仅接口路由：还原 10 */
				uci.set('network', 'wan', 'metric', global ? '30' : (this._ctx && this._ctx.wanMetric) || '10');
			} else {
				uci.remove('network', 'vpn');
				for (const s of uci.sections('network', 'wireguard_vpn')) uci.remove('network', s['.name']);
				uci.set('network', 'wan', 'metric', '10');
			}

			return uci.save().then(() => uci.apply(120, false)).then(() => {
				const box = document.getElementById('vpn-result');
				box.innerHTML = '<div class="alert-message info"><h4>' +
					esc(T('已保存，正在应用并等待 VPN 连接…', 'Saved, applying and waiting for the VPN…')) + '</h4></div>';
				return this._report();
			}).catch(e => {
				td.toast(T('应用失败：', 'Apply failed: ') + (e && e.message ? e.message : e));
			});
		});
	}
});
