'use strict';
'require view';
'require uci';
'require rpc';
'require ui';
'require bingo.common as td';

/* 频谱分析页 —— Wi-Fi 组末位（替代原生 channel_analysis 页）。
 * 数据源：iwinfo scan（周边 AP 分布）。参考 TP-Link/小米信道分析：
 * 分 2.4G/5G 页签，表格 = 信道｜AP 数｜最强信号｜干扰等级（色点）；
 * 页顶给出「推荐信道」；当前信道行高亮。轮询 5s 刷新。
 * 黑名单页同款风格；不影响其它页面。 */

const T = td.T, esc = td.esc;
const callScan = rpc.declare({ object: 'iwinfo', method: 'scan', params: ['device'], expect: { results: [] } });

function lv(apCount, sig) {
	if (apCount >= 8 || sig > -50) return { t: T('高', 'High'), c: 'lv-high' };
	if (apCount >= 3 || sig > -65) return { t: T('中', 'Med'), c: 'lv-mid' };
	return { t: T('低', 'Low'), c: 'lv-low' };
}

return view.extend({
	load() { return L.resolveDefault(uci.load('wireless'), null).then(() => ({ radios: {} })); },

	applyChan(chan) {
		return uci.load('wireless').then(() => {
			const r = this._ctx.radio;
			uci.set('wireless', r, 'channel', String(chan));
			return uci.save().then(() => uci.apply(120, false)).then(() => {
				document.getElementById('spec-result').innerHTML =
					'<div class="alert-message info"><h4>' + esc(T('已切换到信道 ', 'Switched to channel ') + chan) + '</h4></div>';
				this._ctx.refresh();
			}).catch(e => td.toast(T('应用失败：', 'Apply failed: ') + (e && e.message ? e.message : e)));
		});
	},

	render(data) {
		this._ctx = { radio: 'radio0', body: null };
		const tabs = E('div', { 'class': 'net-f' }, [
			E('label', {}, [T('频段', 'Band')]),
			E('select', { id: 'spec-band', 'class': 'net-i' }, [
				E('option', { value: 'radio0' }, ['2.4G']),
				E('option', { value: 'radio1' }, ['5G'])
			])
		]);
		const refBtn = E('button', { 'class': 'btn small', 'id': 'spec-refresh' }, [T('刷新', 'Refresh')]);
		refBtn.addEventListener('click', () => this._ctx.refresh());
		const rec = E('div', { 'class': 'alert-message info', id: 'spec-rec' }, [E('h4', {}, ['—'])]);
		const recAct = E('div', { id: 'spec-rec-actions', style: 'margin-top:6px' });
		const tbl = E('table', { id: 'spec-tbl' }, [
			E('thead', {}, [E('tr', {}, [
				E('th', { style: 'width:16%' }, [T('信道', 'Channel')]),
				E('th', { style: 'width:20%' }, [T('周边 AP 数', 'APs')]),
				E('th', { style: 'width:26%' }, [T('最强信号', 'Strongest')]),
				E('th', { style: 'width:38%' }, [T('干扰等级', 'Interference')])
			])]),
			E('tbody', { id: 'spec-tbody' })
		]);
		tabs.querySelector('select').addEventListener('change', ev => {
			this._ctx.radio = ev.target.value;
			this._ctx.refresh();
		});
		this._ctx.rec = rec; this._ctx.tbody = tbl.querySelector('tbody');

		const cur = (r) => {
			for (const x of uci.sections('wireless', 'wifi-device'))
				if (x['.name'] == r) return x.channel;
			return '';
		};
		this._ctx.refresh = () => {
			const r = this._ctx.radio, chan = cur(r);
			this._ctx.rec.innerHTML = '<h4>' + esc(T('扫描中…', 'Scanning…')) + '</h4>';
			L.resolveDefault(callScan(r), []).then(list => {
				const by = {};
				for (const a of (list || [])) {
					const c = a.channel;
					if (!by[c]) by[c] = { n: 0, sig: -200 };
					by[c].n++;
					if (a.signal > by[c].sig) by[c].sig = a.signal;
				}
				const tb = this._ctx.tbody;
				tb.innerHTML = '';
				const chs = Object.keys(by).map(Number).sort((a, b) => a - b);
				if (!chs.length) {
					tb.appendChild(E('tr', {}, [E('td', { colspan: '4', style: 'text-align:center;color:#888;padding:10px' }, [T('未扫描到周边 AP', 'No nearby APs')])]));
				}
				for (const c of chs) {
					const d = by[c], L2 = lv(d.n, d.sig);
					tb.appendChild(E('tr', { 'class': 'rt-row' + (c == chan ? ' spec-cur' : '') }, [
						E('td', {}, [String(c) + (c == chan ? T('（当前）', ' (current)') : '')]),
						E('td', {}, [String(d.n)]),
						E('td', {}, [d.sig > -200 ? d.sig + ' dBm' : '—']),
						E('td', {}, [E('span', { 'class': 'lv-dot ' + L2.c }, []), L2.t])
					]));
				}
				/* 推荐信道：常用信道集中扰最低 */
				const cands = (r == 'radio0') ? [1, 6, 11] : [36, 44, 149, 157];
				let best = null, bestN = 1e9;
				for (const c of cands) {
					const n = by[c] ? by[c].n : 0;
					if (n < bestN && c != chan) { best = c; bestN = n; }
				}
				this._ctx.rec.textContent = '';
				this._ctx.rec.innerHTML = '<h4>' + esc(
					(best ? T('推荐信道：', 'Recommended: ') + best + T('（周边 AP 最少）', ' (fewest APs)') : T('当前信道已是周边 AP 最少的推荐信道。', 'Current channel is already optimal.'))) + '</h4>';
				const btnBox = document.getElementById('spec-rec-actions');
				if (btnBox) {
					btnBox.innerHTML = '';
					if (best) {
						const ab = E('button', { 'class': 'btn small primary' }, [T('应用推荐信道', 'Apply recommended channel')]);
						ab.addEventListener('click', () => this.applyChan(best));
						btnBox.appendChild(ab);
					}
				}
			});
		};

		return E('div', { 'class': 'td-spec' }, [
			E('div', { 'class': 'td-head' }, [
				E('h1', {}, [T('频谱分析', 'Channel Analysis')]),
				E('small', {}, [T('查看各信道占用与干扰，选择更空闲的信道可提升 Wi-Fi 速度。', 'Check channel usage; a quieter channel means faster Wi-Fi.')])
			]),
			E('section', { 'class': 'td-card td-sect' }, [tabs, refBtn, rec, recAct]),
			E('section', { 'class': 'td-card td-sect' }, [tbl]),
			E('div', { id: 'spec-result' })
		].slice());
		window.setTimeout(() => this._ctx.refresh(), 1500);
		window.setTimeout(() => { if (!document.querySelectorAll('#spec-tbody tr').length) this._ctx.refresh(); }, 6000);
	}
});
