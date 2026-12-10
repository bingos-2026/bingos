'use strict';
'require view';
'require ui';
'require uci';
'require rpc';
'require bingo.common as td';

/* 多WAN页 —— 网络 → 多WAN（IPv6 之后）。
 * 多WAN 引擎用官方 mwan3（opkg 安装），本页做简化管理层：
 *   1) 第二有线 WAN：把一个 LAN 口切出 br-lan，建 network.wan2（DHCP）；
 *   2) 无线 WAN：STA 段 wireless.wwan 绑 network.wwan（模式页不动这个段）；
 *   3) 分流策略：仅主 WAN / 主备（按序兜底）/ 负载均衡（等权），改写 mwan3 的
 *      member/policy/rule 层（主题接管策略层，具名 bingo_*，幂等重建）。
 * 约定：
 *  - 上行 metric 口径：wan=10、wan2=20、wwan=30（netifd 侧，mwan3 主导策略路由）；
 *  - 策略选择记忆在 bingo.multiwan.policy（off/pri/bal），缺省按 default_rule_v4 探测；
 *  - IPv6 不做分流：default_rule_v6 → unreachable（wan6 维持原状）；
 *  - 状态用 ubus 'mwan3' status（luci-app-mwan3 自带对象，ACL 授权后可读）；
 *  - 应用走 LuCI 原生管道：uci.set/unset/remove → save → apply(120, false)。 */

const T = td.T, esc = td.esc;

const callMwan3 = rpc.declare({ object: 'mwan3', method: 'status', expect: { '': {} } });
const callScan = rpc.declare({ object: 'iwinfo', method: 'scan', params: [ 'device' ], expect: { '': {} } });
const callIfs = rpc.declare({ object: 'network.interface', method: 'dump', expect: { 'interface': [] } });

function asList(v) {
	if (Array.isArray(v)) return v;
	return v ? String(v).split(/\s+/) : [];
}

function opt(section, name, fallback) {
	const v = section ? section[name] : null;
	return (v == null || v === '') ? (fallback || '') : v;
}

/* 参与多WAN 的上行清单（按优先级排序）；mode 为 off 时仅 wan */
function uplinkPlan(wan2Dev, wifiOn) {
	const list = [ { name: 'wan', label: T('主 WAN（外网口）', 'Main WAN') } ];
	if (wan2Dev) list.push({ name: 'wan2', label: T('第二 WAN（' + wan2Dev + '）', '2nd WAN (' + wan2Dev + ')') });
	if (wifiOn) list.push({ name: 'wwan', label: T('无线 WAN', 'Wireless WAN') });
	return list;
}

/* 策略层幂等重建：删全部 member/policy，重建 bingo_* 具名段 */
function rebuildPolicies(uplinks, mode) {
	for (const s of uci.sections('mwan3', 'member'))
		uci.remove('mwan3', s['.name']);
	for (const s of uci.sections('mwan3', 'policy'))
		uci.remove('mwan3', s['.name']);

	const names = uplinks.map(u => u.name);
	/* 每上行两个 member：均衡用 m1，主备按位次 mN */
	for (const u of uplinks) {
		uci.add('mwan3', 'member', u.name + '_m1_w3');
		uci.set('mwan3', u.name + '_m1_w3', 'interface', u.name);
		uci.set('mwan3', u.name + '_m1_w3', 'metric', '1');
		uci.set('mwan3', u.name + '_m1_w3', 'weight', '3');
	}

	/* wan_only：只走主 WAN */
	uci.add('mwan3', 'policy', 'bingo_wan_only');
	uci.set('mwan3', 'bingo_wan_only', 'use_member', [ 'wan_m1_w3' ]);

	if (names.length > 1) {
		/* 主备：第 i 个上行 member metric=i（前者在线时后者不接管） */
		uci.add('mwan3', 'policy', 'bingo_pri');
		const priMembers = uplinks.map((u, i) => {
			const sid = u.name + '_pri' + i;
			uci.add('mwan3', 'member', sid);
			uci.set('mwan3', sid, 'interface', u.name);
			uci.set('mwan3', sid, 'metric', String(i + 1));
			uci.set('mwan3', sid, 'weight', '3');
			return sid;
		});
		uci.set('mwan3', 'bingo_pri', 'use_member', priMembers);

		/* 负载均衡：全部 metric 1 等权 */
		uci.add('mwan3', 'policy', 'bingo_bal');
		uci.set('mwan3', 'bingo_bal', 'use_member', names.map(n => n + '_m1_w3'));
	}

	/* 默认规则：v4 按所选策略；v6 不分流 → unreachable */
	const usePolicy = (mode == 'bal') ? 'bingo_bal'
		: (mode == 'pri' && names.length > 1) ? 'bingo_pri'
		: 'bingo_wan_only';
	if (!uci.get('mwan3', 'default_rule_v4'))
		uci.add('mwan3', 'rule', 'default_rule_v4');
	uci.set('mwan3', 'default_rule_v4', 'dest_ip', '0.0.0.0/0');
	uci.set('mwan3', 'default_rule_v4', 'use_policy', usePolicy);
	uci.set('mwan3', 'default_rule_v4', 'family', 'ipv4');
	if (!uci.get('mwan3', 'default_rule_v6'))
		uci.add('mwan3', 'rule', 'default_rule_v6');
	uci.set('mwan3', 'default_rule_v6', 'dest_ip', '::/0');
	uci.set('mwan3', 'default_rule_v6', 'use_policy', 'unreachable');
	uci.set('mwan3', 'default_rule_v6', 'family', 'ipv6');
	/* 旧 https sticky 规则指向被重建的策略名，清掉防悬空 */
	if (uci.get('mwan3', 'https'))
		uci.remove('mwan3', 'https');
	return usePolicy;
}

/* mwan3 interface 段：参与=enabled 1；不参与=enabled 0（保留段配置） */
function ifaceSec(name, on) {
	if (!uci.get('mwan3', name))
		uci.add('mwan3', 'interface', name);
	uci.set('mwan3', name, 'enabled', on ? '1' : '0');
	uci.set('mwan3', name, 'family', 'ipv4');
	if (!asList(uci.get('mwan3', name, 'track_ip')).length) {
		/* 国内环境默认探测目标：1.0.0.1/1.1.1.1 在不少线路上不可达 */
		uci.set('mwan3', name, 'track_ip', [ '223.5.5.5', '119.29.29.29' ]);
		uci.set('mwan3', name, 'reliability', '1');
		uci.set('mwan3', name, 'count', '1');
	}
}

return view.extend({
	load() {
		return L.resolveDefault(uci.load([ 'network', 'wireless', 'mwan3', 'bingo' ]), null).then(() => {
			const wan2 = uci.get('network', 'wan2') || {};
			const wan2Dev = wan2.device || null;
			const sta = uci.get('wireless', 'wwan') || {};
			const wifiOn = (sta.disabled != '1' && sta.ssid);
			const ports = asList(uci.get('network', '@device[0]', 'ports'))
				.filter(p => p && p != 'wan');
			const mode = (uci.get('bingo', 'multiwan', 'policy') || '')
				|| ((uci.get('mwan3', 'default_rule_v4', 'use_policy') == 'bingo_bal') ? 'bal'
					: (uci.get('mwan3', 'globals', 'enabled') == '0') ? 'off'
					: (ports.length && wan2Dev) || wifiOn ? 'pri' : 'off');
			const radios = (uci.sections('wireless', 'wifi-device') || []).map(r => ({
				id: r['.name'], band: r.band || ''
			}));
			return Promise.all([
				L.resolveDefault(callMwan3(), null),
				L.resolveDefault(callIfs(), [])
			]).then(([ mw, ifs ]) => ({
				wan2Dev: wan2Dev, sta: sta, wifiOn: wifiOn,
				ports: ports, mode: mode, radios: radios,
				mw: mw, ifs: ifs || []
			}));
		});
	},

	/* 状态行：上行名 + 状态点 + IP；mwStatus 取 ubus mwan3 status 的 interface 段 */
	statusRows(root, uplinks, mwStatus, ifs) {
		const box = root.querySelector('.mw-status');
		box.innerHTML = '';
		const v4 = name => {
			const i = (ifs || []).find(x => x.interface == name);
			return i ? (((i['ipv4-address'] || [])[0] || {}).address || '') : '';
		};
		for (const u of uplinks) {
			const im = mwStatus && mwStatus.interfaces;
			const st = (mwStatus && mwStatus[u.name]) ? mwStatus[u.name]
				: (im && im[u.name]) ? im[u.name] : null;
			const online = st && /online/i.test(String(st.status || st));
			const down = st && /offline|failed|error/i.test(String(st.status || st));
			const dot = E('span', { 'class': 'mw-dot' + (online ? ' up' : down ? ' down' : '') });
			const ipTxt = v4(u.name) ? ' · ' + v4(u.name) : '';
			box.appendChild(E('div', { 'class': 'mw-row' }, [
				dot,
				E('strong', {}, [u.label]),
				E('span', { 'class': 'mw-hint' },
					[ st ? String(st.status || st) + ipTxt : T('未参与多WAN', 'not in multi-WAN') ])
			]));
		}
	},

	render(data) {
		const self = this;
		const wan2Dev = data.wan2Dev;
		const uplinks = uplinkPlan(wan2Dev, data.wifiOn);

		/* ---- 状态卡 ---- */
		const stCard = E('section', { 'class': 'td-card td-sect' }, [
			E('div', { 'class': 'td-head' }, [E('h2', {}, [T('上行状态', 'Uplink status')])]),
			E('div', { 'class': 'mw-status' })
		]);

		/* ---- 第二有线 WAN：LAN 口切换 ---- */
		const portSel = E('select', { id: 'mw-port', 'class': 'net-i' }, [
			E('option', { value: '' }, [T('关闭（作为 LAN 口）', 'Off (acts as LAN port)')])
		]);
		for (const p of data.ports)
			portSel.appendChild(E('option', { value: p }, [T('启用（' + p + ' 切为 WAN）', 'Enable (' + p + ' becomes WAN)')]));
		portSel.value = wan2Dev || '';

		/* ---- 无线 WAN ---- */
		const wifiOn = E('select', { id: 'mw-wifi-on', 'class': 'net-i' }, [
			E('option', { value: '0' }, [T('关闭', 'Off')]),
			E('option', { value: '1' }, [T('启用（无线作为 WAN）', 'Enable (wireless as WAN)')])
		]);
		wifiOn.value = data.wifiOn ? '1' : '0';

		const band = E('select', { id: 'mw-band', 'class': 'net-i' }, []);
		for (const r of data.radios) {
			const is2g = (r.band == '2g');
			band.appendChild(E('option', { value: r.id },
				[ is2g ? T('2.4G', '2.4G') : T('5G', '5G') ]));
		}
		band.value = (data.sta.device && data.radios.some(r => r.id == data.sta.device))
			? data.sta.device : (data.radios[0] || {}).id;

		const ssidMode = E('select', { id: 'mw-ssid-mode', 'class': 'net-i' }, [
			E('option', { value: 'scan' }, [T('扫描选择', 'Pick from scan')]),
			E('option', { value: 'manual' }, [T('手动输入', 'Enter manually')])
		]);
		const ssidSel = E('select', { id: 'mw-ssid', 'class': 'net-i' });
		const ssidManual = E('input', { id: 'mw-ssid-manual', 'class': 'net-i', type: 'text',
			value: data.sta.ssid || '', placeholder: T('上级 Wi-Fi 名称', 'Upstream SSID') });
		const pass = E('input', { id: 'mw-pass', 'class': 'net-i', type: 'password', value: '', placeholder: '' });
		const passHint = E('span', { 'class': 'md-hint', id: 'mw-pass-hint' });
		if (data.wifiOn && data.sta.encryption && data.sta.encryption != 'none')
			passHint.textContent = T('留空保持现有密码', 'Leave empty to keep the current password');

		const scanBtn = E('button', { 'class': 'btn', 'type': 'button' }, [T('重新扫描', 'Rescan')]);
		const scanState = E('span', { 'class': 'md-hint', id: 'mw-scan-state' });

		const fillScan = (keepSsid) => {
			scanState.textContent = T('扫描中…', 'Scanning…');
			L.resolveDefault(callScan(band.value), {}).then(res => {
				const list = (res && res.results) || [];
				ssidSel.innerHTML = '';
				for (const r of list) {
					if (!r.ssid) continue;
					ssidSel.appendChild(E('option', { value: r.ssid },
						[ r.ssid + '  (' + (r.signal != null ? r.signal + ' dBm' : '?') +
						  (r.channel != null ? ', ch ' + r.channel : '') + ')' ]));
				}
				scanState.textContent = list.length
					? T('共 ' + list.length + ' 个网络', list.length + ' networks found')
					: T('未扫到网络，请重扫或改用手动输入', 'No networks found — rescan or enter manually');
				if (keepSsid) {
					for (const o of ssidSel.options) if (o.value == keepSsid) ssidSel.value = keepSsid;
				}
			});
		};

		const scanRow = E('div', { 'class': 'net-f mw-wifi' }, [
			E('label', { 'for': 'mw-ssid' }, [T('上级网络', 'Upstream network')]),
			ssidSel, scanBtn, scanState
		]);
		const manualRow = E('div', { 'class': 'net-f mw-wifi' }, [
			E('label', { 'for': 'mw-ssid-manual' }, [T('上级网络', 'Upstream network')]),
			ssidManual
		]);
		const syncSsidMode = () => {
			const scan = ssidMode.value == 'scan';
			scanRow.style.display = scan ? '' : 'none';
			manualRow.style.display = scan ? 'none' : '';
		};
		ssidMode.addEventListener('change', syncSsidMode);

		const initialSsid = data.sta.ssid || '';
		const wifiRows = [
			E('div', { 'class': 'net-f' }, [E('label', { 'for': 'mw-wifi-on' }, [T('无线 WAN', 'Wireless WAN')]), wifiOn]),
			E('div', { 'class': 'net-f mw-wifi' }, [E('label', { 'for': 'mw-band' }, [T('上级频段', 'Upstream band')]), band]),
			E('div', { 'class': 'net-f mw-wifi' }, [E('label', { 'for': 'mw-ssid-mode' }, [T('SSID 方式', 'SSID source')]), ssidMode]),
			scanRow, manualRow,
			E('div', { 'class': 'net-f mw-wifi' }, [E('label', { 'for': 'mw-pass' }, [T('Wi-Fi 密码', 'Wi-Fi password')]), pass, passHint])
		];
		const syncWifi = () => {
			const on = wifiOn.value == '1';
			for (const r of wifiRows.slice(1))
				r.style.display = on ? '' : 'none';
		};
		wifiOn.addEventListener('change', syncWifi);

		/* ---- 分流策略 ---- */
		const modeSel = E('select', { id: 'mw-mode', 'class': 'net-i' }, [
			E('option', { value: 'off' }, [T('仅主 WAN（不启用多WAN）', 'Main WAN only (multi-WAN off)')]),
			E('option', { value: 'pri' }, [T('主备模式（按序自动切换）', 'Failover (automatic switchover)')]),
			E('option', { value: 'bal' }, [T('负载均衡（各上行分担流量）', 'Load balancing (traffic split)')])
		]);
		modeSel.value = data.mode;
		const modeNote = E('p', { 'class': 'md-note' });
		const syncMode = () => {
			modeNote.textContent = (modeSel.value == 'bal')
				? T('所有参与的上行按等权分担流量，链路质量由 mwan3 跟踪探测（ping 1.0.0.1 / 1.1.1.1），异常上行自动退出分担。',
				    'All participating uplinks share the traffic equally; mwan3 keeps tracking each link and drops failed ones automatically.')
				: (modeSel.value == 'pri')
					? T('主 WAN 优先；主 WAN 探测失联后自动切到下一个上行，恢复后切回。优先级：主 WAN → 第二 WAN → 无线 WAN。',
					    'Main WAN first; on failure traffic moves to the next uplink and back on recovery. Priority: main WAN → 2nd WAN → wireless WAN.')
					: T('只使用主 WAN 上网，多WAN 分流关闭（其他上行仅保留配置不参与）。',
					    'Only the main WAN is used; multi-WAN routing is off (other uplinks keep their config but stay idle).');
		};
		modeSel.addEventListener('change', syncMode);

		/* ---- SSID 变化时清空密码（防止把旧密码带到新网络） ---- */
		const clearPassIfSsidChanged = () => {
			const cur = (ssidMode.value == 'manual') ? ssidManual.value : ssidSel.value;
			if (cur && cur != initialSsid) { pass.value = ''; passHint.textContent = ''; }
		};
		ssidManual.addEventListener('input', clearPassIfSsidChanged);
		ssidSel.addEventListener('change', clearPassIfSsidChanged);
		band.addEventListener('change', () => { pass.value = ''; fillScan(null); });
		scanBtn.addEventListener('click', () => { fillScan(null); });

		const applyBtn = E('button', { 'class': 'btn primary large', 'style': 'margin-top:14px' },
			[T('保存并应用', 'Save and apply')]);
		applyBtn.addEventListener('click', ui.createHandlerFn(this, 'apply'));
		this._ctx = {
			portSel: portSel, wifiOn: wifiOn, band: band, ssidMode: ssidMode,
			pass: pass, initialSsid: initialSsid, modeSel: modeSel
		};

		const root = E('div', { 'class': 'td-multiwan' }, [
			E('div', { 'class': 'td-head' }, [
				E('h1', {}, [T('多WAN', 'Multi-WAN')]),
				E('small', {}, [T('把 LAN 口切出作第二 WAN、用无线作 WAN，并选择分流策略。多WAN 引擎为 mwan3。', 'Turn a LAN port into a second WAN, use wireless as a WAN, and pick the routing policy. Powered by mwan3.')])
			]),
			stCard,
			E('section', { 'class': 'td-card td-sect' }, [
				E('div', { 'class': 'td-head' }, [E('h2', {}, [T('上行口', 'Uplink ports')])]),
				E('div', { 'class': 'net-f' }, [E('label', { 'for': 'mw-port' }, [T('第二 WAN 口', 'Second WAN port')]), portSel]),
				E('p', { 'class': 'md-note' }, [T('选中后该口从 LAN 桥移出、作为独立 WAN 口（DHCP 获取地址），可接光猫/上级路由。注意：若当前管理设备正接在这个口上，应用后会断开连接，请用其他口或 Wi-Fi 管理。', 'The selected port is removed from the LAN bridge and becomes a standalone WAN port (DHCP). Note: if your management device is connected via this port, the connection drops after applying — manage via another port or Wi-Fi.')]),
				wifiRows[0],
				E('div', { 'class': 'mw-wifi-box' }, wifiRows.slice(1)),
				E('p', { 'class': 'md-note' }, [T('无线 WAN 用 STA 关联上级热点，走 NAT 出网；与模式页的中继/放大互相独立。', 'The wireless WAN associates to an upstream hotspot via STA behind NAT; independent of the repeater/WISP modes on the Mode page.')])
			]),
			E('section', { 'class': 'td-card td-sect' }, [
				E('div', { 'class': 'td-head' }, [E('h2', {}, [T('分流策略', 'Routing policy')])]),
				E('div', { 'class': 'net-f' }, [E('label', { 'for': 'mw-mode' }, [T('策略', 'Policy')]), modeSel]),
				modeNote
			]),
			applyBtn,
			E('div', { id: 'mw-result' })
		]);

		this.statusRows(root, uplinks, data.mw, data.ifs);
		syncSsidMode();
		syncWifi();
		syncMode();
		/* 上级现状回显：SSID 未配置时默认手动输入；参与中的无线 WAN 自动扫一次 */
		if (wifiOn.value == '1') {
			if (data.sta.ssid) fillScan(data.sta.ssid); else fillScan(null);
			if (!data.sta.ssid) ssidMode.value = 'manual';
		}
		return root;
	},

	_report(box, uplinks) {
		return new Promise(res => setTimeout(res, 8000)).then(() =>
			Promise.all([
				L.resolveDefault(callMwan3(), null),
				L.resolveDefault(callIfs(), [])
			]).then(([ mw, ifs ]) => {
				this.statusRows(document.querySelector('.td-multiwan'), uplinks, mw, ifs);
				const online = uplinks.filter(u => {
					const im = mw && mw.interfaces;
					const st = (mw && mw[u.name]) || (im && im[u.name]);
					return st && /online/i.test(String(st.status || st));
				});
				const h = box.querySelector('h4');
				if (h) h.textContent = online.length
					? T('已应用，当前在线上行：' + online.map(u => u.name).join('、'),
					    'Applied. Online uplinks: ' + online.map(u => u.name).join(', '))
					: T('已应用。暂无上行在线，请核对线路/上级 Wi-Fi，或查看系统日志。', 'Applied. No uplink is online yet — check the line/upstream Wi-Fi or the system log.');
			}));
	},

	apply() {
		const ctx = this._ctx;
		const mode = ctx.modeSel.value;
		const port = ctx.portSel.value;
		const wifiEnable = ctx.wifiOn.value == '1';

		/* ---- 上行集合 ---- */
		const wan2Dev = port || null;
		const wifiOn = wifiEnable;
		const uplinks = uplinkPlan(wan2Dev, wifiOn);

		/* ---- 无线 WAN 校验 ---- */
		let ssid = '', key = '';
		if (wifiOn) {
			ssid = (ctx.ssidMode.value == 'manual')
				? document.getElementById('mw-ssid-manual').value.trim()
				: document.getElementById('mw-ssid').value;
			if (!ssid) { td.toast(T('请选择或输入上级 Wi-Fi 名称', 'Pick or enter the upstream SSID')); return; }
			key = document.getElementById('mw-pass').value;
		}

		return uci.load([ 'network', 'wireless', 'mwan3', 'bingo' ]).then(() => {
			/* ---- 第二 WAN：br-lan ports + network.wan2 ---- */
			const curPorts = asList(uci.get('network', '@device[0]', 'ports'));
			const oldDev = (uci.get('network', 'wan2') || {}).device || null;
			let ports = curPorts.slice();
			if (oldDev && ports.indexOf(oldDev) < 0) ports.push(oldDev);   // 先归位旧口
			ports = ports.filter(p => p != wan2Dev && p && p != 'wan');
			uci.set('network', '@device[0]', 'ports', ports);

			if (wan2Dev) {
				if (!uci.get('network', 'wan2')) uci.add('network', 'interface', 'wan2');
				uci.set('network', 'wan2', 'device', wan2Dev);
				uci.set('network', 'wan2', 'proto', 'dhcp');
				uci.set('network', 'wan2', 'metric', '20');
			} else if (uci.get('network', 'wan2')) {
				uci.remove('network', 'wan2');
			}

			/* ---- 无线 WAN：STA 段 wireless.wwan 绑 network.wwan ---- */
			if (!uci.get('network', 'wwan')) {
				uci.add('network', 'interface', 'wwan');
				uci.set('network', 'wwan', 'proto', 'dhcp');
			}
			uci.set('network', 'wwan', 'metric', wan2Dev ? '30' : '20');

			if (!uci.get('wireless', 'wwan')) uci.add('wireless', 'wifi-iface', 'wwan');
			uci.set('wireless', 'wwan', 'device', ctx.band.value);
			uci.set('wireless', 'wwan', 'mode', 'sta');
			uci.set('wireless', 'wwan', 'network', 'wwan');
			uci.set('wireless', 'wwan', 'disabled', wifiOn ? '0' : '1');
			if (wifiOn) {
				const ssidChanged = !ctx.initialSsid || ssid != ctx.initialSsid;
				uci.set('wireless', 'wwan', 'ssid', ssid);
				if (key) {
					uci.set('wireless', 'wwan', 'encryption', 'psk2');
					uci.set('wireless', 'wwan', 'key', key);
				} else if (ssidChanged) {
					/* SSID 变了又没填密码 = 上级是开放网；必须清 key 防旧密码残留 */
					uci.set('wireless', 'wwan', 'encryption', 'none');
					uci.unset('wireless', 'wwan', 'key');
				}
			}

			/* ---- network metric 口径：wan=10 / wan2=20 / wwan=20或30 ---- */
			uci.set('network', 'wan', 'metric', '10');

			/* ---- firewall：第二/无线上行必须挂进 wan zone，否则 NAT 与入站规则不覆盖 ----
			 * LuCI uci 模块没有 add_list，读整表 append 后 uci.set 重写列表 */
			return uci.load('firewall').then(() => {
				for (const z of uci.sections('firewall', 'zone')) {
					const nets = Array.isArray(z.network) ? z.network : String(z.network || '').split(/\s+/);
					if (nets.indexOf('wan') < 0 || z.masq != '1') continue;
					const want = [ wan2Dev ? 'wan2' : null, wifiOn ? 'wwan' : null ]
						.filter(v => v && nets.indexOf(v) < 0);
					if (want.length) uci.set('firewall', z['.name'], 'network', nets.concat(want));
				}
			}).then(() => {
			/* ---- mwan3 策略层重建 + 接口参与/退出 ---- */
			const usePolicy = rebuildPolicies(uplinks, mode);
			for (const u of uplinks) ifaceSec(u.name, true);
			for (const n of [ 'wan2', 'wwan' ])
				if (!uplinks.some(u => u.name == n)) ifaceSec(n, false);
			/* 引擎总开关：off=关（不建策略路由）；其余开 */
			uci.set('mwan3', 'globals', 'enabled', (mode == 'off') ? '0' : '1');

			/* ---- 记忆策略选择 ---- */
			if (!uci.get('bingo', 'multiwan')) uci.add('bingo', 'multiwan', 'multiwan');
			uci.set('bingo', 'multiwan', 'policy', mode);
			});

			return uci.save().then(() => uci.apply(120, false)).then(() => {
				const box = document.getElementById('mw-result');
				box.innerHTML = '<div class="alert-message info"><h4>' +
					esc(T('已保存，正在应用（多WAN 策略：' + usePolicy + '）…',
					      'Saved, applying (multi-WAN policy: ' + usePolicy + ')…')) + '</h4></div>';
				return this._report(box, uplinks);
			}).catch(e => {
				td.toast(T('应用失败：', 'Apply failed: ') + (e && e.message ? e.message : e));
			});
		});
	}
});
