
var DATA = null;
const NS = "http://www.w3.org/2000/svg";
const SCENE_NAMES = {0:"会话",1:"好友转发",2:"朋友圈",3:"腾讯微博",4:"搜一搜",5:"公众号主页",6:"推荐",7:"其他"};
const fmt = n => (n === null || n === undefined || n === "" || isNaN(n)) ? "-" : Number(n).toLocaleString("zh-CN", {maximumFractionDigits: 2});
const shortDate = d => d ? d.slice(5) : "";
let rangeDays = 30;

function svgEl(name, attrs) {
  const el = document.createElementNS(NS, name);
  for (const k in attrs) el.setAttribute(k, attrs[k]);
  return el;
}

function lineChart(svgId, labels, values, color, opts = {}) {
  const svg = document.getElementById(svgId);
  const W = 600, H = 200, padL = 42, padR = 14, padT = 12, padB = 26;
  svg.setAttribute("viewBox", `0 0 ${W} ${H}`);
  svg.setAttribute("preserveAspectRatio", "none");
  svg.innerHTML = "";
  if (!values.length) {
    const t = svgEl("text", {x: W/2, y: H/2, "text-anchor": "middle", fill: "#9aa0a6", "font-size": 13});
    t.textContent = "暂无数据";
    svg.appendChild(t); return;
  }
  const maxV = Math.max(1, ...values) * 1.15;
  const x = i => padL + (labels.length === 1 ? 0 : i * (W - padL - padR) / (labels.length - 1));
  const y = v => padT + (1 - v / maxV) * (H - padT - padB);
  for (let g = 0; g <= 3; g++) {
    const v = maxV * g / 3, yy = y(v);
    svg.appendChild(svgEl("line", {x1: padL, x2: W - padR, y1: yy, y2: yy, stroke: "#edf0f3", "stroke-width": 1}));
    const tx = svgEl("text", {x: padL - 6, y: yy + 4, "text-anchor": "end", fill: "#9aa0a6", "font-size": 10});
    tx.textContent = Number.isInteger(v) ? v : v.toFixed(1);
    svg.appendChild(tx);
  }
  const pts = values.map((v, i) => [x(i), y(v)]);
  const dLine = pts.map((p, i) => (i ? "L" : "M") + p[0].toFixed(1) + " " + p[1].toFixed(1)).join(" ");
  const dArea = dLine + ` L ${x(values.length - 1).toFixed(1)} ${H - padB} L ${x(0).toFixed(1)} ${H - padB} Z`;
  svg.appendChild(svgEl("path", {d: dArea, fill: color, opacity: 0.10}));
  svg.appendChild(svgEl("path", {d: dLine, fill: "none", stroke: color, "stroke-width": 2, "stroke-linejoin": "round"}));
  if (opts.ma && opts.ma.length === values.length) {
    let d2 = "", started = false;
    opts.ma.forEach((v, i) => {
      if (v === null || v === undefined) { started = false; return; }
      const px = x(i).toFixed(1), py = y(v).toFixed(1);
      d2 += (started ? "L" : "M") + px + " " + py + " ";
      started = true;
    });
    if (d2) svg.appendChild(svgEl("path", {d: d2, fill: "none", stroke: "#8b93a1", "stroke-width": 1.5, "stroke-dasharray": "4 3"}));
  }
  if (values.length <= 16) {
    pts.forEach(p => svg.appendChild(svgEl("circle", {cx: p[0], cy: p[1], r: 3, fill: "#fff", stroke: color, "stroke-width": 2})));
  }
  const idxs = new Set([0, Math.floor((labels.length - 1) / 2), labels.length - 1]);
  idxs.forEach(i => {
    const tx = svgEl("text", {x: x(i), y: H - 6, "text-anchor": i === 0 ? "start" : (i === labels.length - 1 ? "end" : "middle"), fill: "#9aa0a6", "font-size": 10});
    tx.textContent = shortDate(labels[i]);
    svg.appendChild(tx);
  });
}

function lastN(arr, n) { return (n === 0 || !n) ? arr.slice() : arr.slice(Math.max(0, arr.length - n)); }

function renderRange() {
  const d = DATA;
  const c = lastN(d.content, rangeDays);
  const u = lastN(d.users, rangeDays);
  const label = rangeDays === 7 ? "近7天" : (rangeDays === 30 ? "近30天" : "全部期间");

  document.getElementById("k-read-label").textContent = label + "阅读人数";
  document.getElementById("k-share-label").textContent = label + "分享人数";
  const reads = c.reduce((a, b) => a + (b.read_uv || 0), 0);
  const shares = c.reduce((a, b) => a + (b.share_uv || 0), 0);
  document.getElementById("k-read").textContent = fmt(reads);
  document.getElementById("k-share").textContent = fmt(shares);
  const rangeText = c.length ? `${c[0].date} 至 ${c[c.length - 1].date}` : "暂无数据";

  // 环比：所选范围紧邻的前一个同长度区间
  const startIdx = d.content.length - c.length;
  let prevC = null;
  if (rangeDays > 0 && startIdx >= rangeDays) prevC = d.content.slice(startIdx - rangeDays, startIdx);
  const deltaHtml = (cur, prev) => {
    if (!prevC || !prev || prev.value === 0) return "";
    const pct = (cur - prev.value) / prev.value * 100;
    const cls = pct >= 0 ? "up" : "down";
    const sign = pct >= 0 ? "+" : "";
    return ` · 较前${rangeDays}天 <span class="${cls}">${sign}${pct.toFixed(1)}%</span>`;
  };
  const prevReads = prevC ? prevC.reduce((a, b) => a + (b.read_uv || 0), 0) : null;
  const prevShares = prevC ? prevC.reduce((a, b) => a + (b.share_uv || 0), 0) : null;
  document.getElementById("k-read-hint").innerHTML = rangeText + deltaHtml(reads, prevReads === null ? null : {value: prevReads});
  document.getElementById("k-share-hint").innerHTML = "来自内容分析" + deltaHtml(shares, prevShares === null ? null : {value: prevShares});
  const periodStart = c.length ? c[0].date : "", periodEnd = c.length ? c[c.length - 1].date : "";
  const pubInRange = d.published.filter(r => !periodStart || (r.create_date >= periodStart && r.create_date <= periodEnd)).length;
  document.getElementById("k-pub-hint").textContent = c.length ? `所选范围发文 ${pubInRange} 篇` : "发表记录篇数";

  const cLabels = c.map(x => x.date), readVals = c.map(x => x.read_uv || 0);
  const ma7 = readVals.length > 14 ? movingAvg(readVals, 7) : null;
  document.getElementById("desc-read").textContent = rangeText + (ma7 ? " · 虚线为7日移动平均" : "");
  lineChart("chart-content", cLabels, readVals, "#07c160", {ma: ma7});
  lineChart("chart-share", cLabels, c.map(x => x.share_uv || 0), "#2f7cf6");
  lineChart("chart-collect", cLabels, c.map(x => x.collection_uv || 0), "#f0a020");

  // scene bars for selected range
  const dates = new Set(c.map(x => x.date));
  const sceneSum = {};
  d.scenes_daily.forEach(x => {
    if (!dates.has(x.date)) return;
    sceneSum[x.scene] = (sceneSum[x.scene] || 0) + (x.read_uv || 0);
  });
  const sceneArr = Object.entries(sceneSum).map(([k, v]) => ({name: SCENE_NAMES[k] || ("场景" + k), read_uv: v}))
    .sort((a, b) => b.read_uv - a.read_uv);
  document.getElementById("desc-scene").textContent = label + "各渠道阅读人数合计（同一人可能来自多个渠道）";
  const wrap = document.getElementById("scene-bars");
  if (!sceneArr.length) wrap.innerHTML = '<div class="empty">暂无来源数据</div>';
  else {
    const max = Math.max(...sceneArr.map(x => x.read_uv || 0), 1);
    wrap.innerHTML = sceneArr.map(x => `
      <div class="bar-row">
        <span>${x.name}</span>
        <div class="bar"><i style="width:${Math.max(2, (x.read_uv || 0) / max * 100)}%"></i></div>
        <span class="val">${fmt(x.read_uv)}</span>
      </div>`).join("");
  }

  const uLabels = u.map(x => x.date);
  document.getElementById("desc-users").textContent = u.length ? `${u[0].date} 至 ${u[u.length - 1].date}，累计 ${fmt(u[u.length - 1].cumulate_user)} 人` : "暂无数据";
  lineChart("chart-users", uLabels, u.map(x => x.cumulate_user || 0), "#07c160");
  document.getElementById("desc-new").textContent = u.length ? `${label}新增 ${fmt(u.reduce((a, b) => a + (b.new_user || 0), 0))} 人，取关 ${fmt(u.reduce((a, b) => a + (b.cancel_user || 0), 0))} 人` : "暂无数据";
  lineChart("chart-new", uLabels, u.map(x => x.new_user || 0), "#2f7cf6");

  renderInsights(c, sceneArr, label);
}

function movingAvg(vals, win) {
  return vals.map((_, i) => {
    if (i < win - 1) return null;
    let s = 0;
    for (let j = i - win + 1; j <= i; j++) s += vals[j] || 0;
    return s / win;
  });
}

function escHtml(s) { return String(s == null ? "" : s).replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","&#39;":"&#39;"}[c])); }

function engRate(r) {
  if (!r.read_total) return null;
  return (r.share_uv || 0) + (r.wow_uv || 0) + (r.like_uv || 0) + (r.collect_uv || 0);
}

function renderInsights(c, sceneArr, label) {
  const d = DATA;
  const readOf = r => (r.read_total != null && r.read_total > 0) ? r.read_total : (r.content_read != null && r.content_read > 0 ? r.content_read : 0);
  const withRead = d.published.filter(r => readOf(r) > 0);
  const topRead = withRead.slice().sort((a, b) => readOf(b) - readOf(a))[0];
  const withRate = withRead.filter(r => r.read_total >= 20).map(r => ({r, rate: engRate(r) / r.read_total * 100})).sort((a, b) => b.rate - a.rate);
  const bestRate = withRate[0];
  const sceneTotal = sceneArr.reduce((a, b) => a + (b.read_uv || 0), 0);
  const topScene = sceneArr[0];
  // 最佳星期
  const wdNames = ["周一", "周二", "周三", "周四", "周五", "周六", "周日"];
  const wd = wdNames.map((n, i) => ({name: n, sum: 0, n: 0}));
  withRead.forEach(r => {
    const dt = new Date((r.create_time + 8 * 3600) * 1000);
    const idx = (dt.getUTCDay() + 6) % 7;
    wd[idx].sum += readOf(r); wd[idx].n++;
  });
  const bestWd = wd.filter(x => x.n > 0).sort((a, b) => (b.sum / b.n) - (a.sum / a.n))[0];

  const cards = [];
  cards.push(`<div class="insight"><div class="t">阅读最高文章</div><div class="v"><span class="ellipsis" title="${escHtml(topRead ? topRead.title : '')}">${escHtml(topRead ? topRead.title : '-')}</span></div><div class="s">${topRead ? (topRead.read_total > 0 ? "阅读(发表后30天) " : "内容分析阅读 ") + fmt(readOf(topRead)) + " 人" : "暂无数据"}</div></div>`);
  cards.push(`<div class="insight"><div class="t">互动率最高文章</div><div class="v"><span class="ellipsis" title="${escHtml(bestRate ? bestRate.r.title : '')}">${escHtml(bestRate ? bestRate.r.title : '-')}</span></div><div class="s">${bestRate ? "互动率 " + bestRate.rate.toFixed(1) + "% · 阅读 " + fmt(bestRate.r.read_total) : "暂无数据"}</div></div>`);
  cards.push(`<div class="insight"><div class="t">${label}第一阅读来源</div><div class="v">${topScene ? escHtml(topScene.name) : "-"}</div><div class="s">${topScene && sceneTotal ? "占各渠道合计 " + (topScene.read_uv / sceneTotal * 100).toFixed(1) + "% · " + fmt(topScene.read_uv) + " 人" : "暂无数据"}</div></div>`);
  cards.push(`<div class="insight"><div class="t">最佳发布星期</div><div class="v">${bestWd ? bestWd.name : "-"}</div><div class="s">${bestWd ? "篇均阅读 " + fmt(Math.round(bestWd.sum / bestWd.n)) + " · " + bestWd.n + " 篇样本" : "暂无数据"}</div></div>`);
  document.getElementById("insights").innerHTML = cards.join("");
  document.getElementById("desc-insights").textContent = "阅读优先取单篇详情（发表后30天），没有则用内容分析窗口阅读；互动率只统计有单篇详情的文章（" + d.published.filter(r => r.read_total > 0).length + "篇）；来源占比基于" + label + "。";
}

function renderEngagement() {
  const list = DATA.published
    .filter(r => r.read_total > 0)
    .map(r => ({r, rate: engRate(r) / r.read_total * 100}))
    .sort((a, b) => b.rate - a.rate)
    .slice(0, 8);
  const el = document.getElementById("eng-list");
  if (!list.length) { el.innerHTML = '<div class="empty">暂无数据</div>'; return; }
  el.innerHTML = list.map((x, i) => {
    const r = x.r;
    const title = r.link ? `<a href="${r.link}" target="_blank" rel="noopener">${escHtml(r.title)}</a>` : escHtml(r.title);
    return `<div class="eng-item">
      <span class="eng-rank">${i + 1}</span>
      <div style="min-width:0">
        <div class="eng-title" title="${escHtml(r.title)}">${title}</div>
        <div class="eng-meta">阅读 ${fmt(r.read_total)} · 分享 ${fmt(r.share_uv)} · 在看 ${fmt(r.wow_uv)} · 点赞 ${fmt(r.like_uv)} · 收藏 ${fmt(r.collect_uv)}</div>
      </div>
      <span class="eng-rate">${x.rate.toFixed(1)}%</span>
    </div>`;
  }).join("");
}

function renderTiming() {
  const readOf = r => (r.read_total != null && r.read_total > 0) ? r.read_total : (r.content_read != null && r.content_read > 0 ? r.content_read : 0);
  const rows = DATA.published.filter(r => readOf(r) > 0);
  const wdNames = ["周一", "周二", "周三", "周四", "周五", "周六", "周日"];
  const wd = wdNames.map(n => ({name: n, sum: 0, n: 0}));
  const slots = [
    {name: "凌晨", from: 0, to: 6, sum: 0, n: 0},
    {name: "上午", from: 6, to: 12, sum: 0, n: 0},
    {name: "下午", from: 12, to: 18, sum: 0, n: 0},
    {name: "晚上", from: 18, to: 24, sum: 0, n: 0},
  ];
  rows.forEach(r => {
    const dt = new Date((r.create_time + 8 * 3600) * 1000);
    const idx = (dt.getUTCDay() + 6) % 7;
    wd[idx].sum += readOf(r); wd[idx].n++;
    const h = dt.getUTCHours();
    const s = slots.find(x => h >= x.from && h < x.to);
    if (s) { s.sum += readOf(r); s.n++; }
  });
  const bars = (arr) => {
    const data = arr.filter(x => x.n > 0).map(x => ({name: x.name, avg: x.sum / x.n, n: x.n}));
    if (!data.length) return '<div class="empty">暂无数据</div>';
    const max = Math.max(...data.map(x => x.avg), 1);
    return data.map(x => `<div class="bar-row">
      <span>${x.name}</span>
      <div class="bar"><i style="width:${Math.max(2, x.avg / max * 100)}%"></i></div>
      <span class="val">${fmt(Math.round(x.avg))}（${x.n}篇）</span>
    </div>`).join("");
  };
  document.getElementById("weekday-list").innerHTML = bars(wd);
  document.getElementById("slot-list").innerHTML = bars(slots);
}

function renderKeywords() {
  const BAD = /[的了是在有我你他她它们这那哪什么怎吗呢吧啊着过把被给让到从对向于以为之其此该个和与及或而但也都就还又再很更最太]/;
  const readOf = r => (r.read_total != null && r.read_total > 0) ? r.read_total : (r.content_read != null && r.content_read > 0 ? r.content_read : 0);
  const map = new Map();
  const art = DATA.published.filter(r => r.title && readOf(r) > 0);
  art.forEach(r => {
    const text = r.title.replace(/[A-Za-z0-9]+/g, " ").replace(/[^\u4e00-\u9fa5]+/g, " ");
    const segs = text.split(/\s+/).filter(Boolean);
    const terms = new Set();
    segs.forEach(seg => {
      for (let n = 2; n <= 4; n++) {
        for (let i = 0; i + n <= seg.length; i++) {
          const w = seg.slice(i, i + n);
          if (!BAD.test(w)) terms.add(w);
        }
      }
    });
    terms.forEach(w => {
      if (!map.has(w)) map.set(w, {term: w, n: 0, read: 0, eng: 0, engN: 0});
      const o = map.get(w);
      o.n++; o.read += readOf(r);
      if (r.read_total > 0) { o.eng += engRate(r) / r.read_total; o.engN++; }
    });
  });
  const all = [...map.values()];
  // 去掉被更长词完全覆盖且篇数不高的碎片词（如“外远”被“海外远程”覆盖）
  const list = all.filter(o => o.n >= 3 && !all.some(p =>
      p.term.length > o.term.length && p.term.includes(o.term) && p.n >= o.n))
    .sort((a, b) => b.n - a.n || (b.read / b.n) - (a.read / a.n))
    .slice(0, 12);
  const wrap = document.getElementById("kw-wrap");
  if (!list.length) { wrap.innerHTML = '<div class="empty">样本不足，暂无关键词</div>'; return; }
  wrap.innerHTML = `<table class="kw">
    <thead><tr><th>关键词</th><th class="num">出现篇数</th><th class="num">篇均阅读</th><th class="num">篇均互动率</th></tr></thead>
    <tbody>${list.map(o => `<tr>
      <td><span class="kw-tag">${escHtml(o.term)}</span></td>
      <td class="num">${o.n}</td>
      <td class="num">${fmt(Math.round(o.read / o.n))}</td>
      <td class="num">${o.engN ? (o.eng / o.engN * 100).toFixed(1) + "%" : "-"}</td>
    </tr>`).join("")}</tbody></table>`;
}

function renderMessages() {
  const m = DATA.msgs;
  document.getElementById("desc-msg").textContent = m.length ? `${m[0].date} 至 ${m[m.length - 1].date}，共 ${fmt(m.reduce((a, b) => a + (b.count || 0), 0))} 条` : "暂无消息数据";
  lineChart("chart-msg", m.map(x => x.date), m.map(x => x.count || 0), "#f0a020");
}

function drawStatic() {
  const d = DATA;
  document.getElementById("acct-name").textContent = (d.meta.nickname || "公众号") + " · 数据看板";
  document.getElementById("acct-sub").textContent = (d.meta.username || "") + (d.meta.acct_type ? " · 订阅号" : "");
  document.getElementById("gen-at").textContent = "更新于 " + d.generated_at;
  const latestUser = d.users[d.users.length - 1];
  document.getElementById("k-cum").textContent = fmt(latestUser ? latestUser.cumulate_user : 0);
  document.getElementById("k-cum-hint").textContent = latestUser ? "截至 " + latestUser.date : "";
  document.getElementById("k-pub").textContent = fmt(d.published.length);
  document.getElementById("foot").textContent = "数据来源：公众号后台（本地只读采集） · 生成时间 " + d.generated_at;
}

let sortKey = "create_time", sortAsc = false, filterMode = "recent", keyword = "";
function recentCutoffDate() {
  const c = DATA.content || [];
  if (!c.length) return "";
  const last = c[c.length - 1].date;
  return new Date(Date.parse(last + "T00:00:00Z") - 29 * 86400000).toISOString().slice(0, 10);
}
function valOf(r, k) {
  if (k === "create_time") return r.create_time || 0;
  return r[k];
}
function getRows() {
  const recentStart = recentCutoffDate();
  return DATA.published
    .filter(r => {
      if (filterMode === "recent" && (!r.create_date || r.create_date < recentStart)) return false;
      if (filterMode === "with-7d" && (r.read_7d === null || r.read_7d === undefined)) return false;
      if (filterMode === "mass" && r.publish_type !== 101) return false;
      if (filterMode === "pub" && r.publish_type !== 1) return false;
      if (keyword && !(r.title || "").toLowerCase().includes(keyword)) return false;
      return true;
    })
    .slice()
    .sort((a, b) => {
      let va = valOf(a, sortKey), vb = valOf(b, sortKey);
      if (va === null || va === undefined) va = -Infinity;
      if (vb === null || vb === undefined) vb = -Infinity;
      if (typeof va === "string") return sortAsc ? va.localeCompare(vb) : vb.localeCompare(va);
      return sortAsc ? va - vb : vb - va;
    });
}

function renderTable() {
  const rows = getRows();
  const tb = document.querySelector("#pub-table tbody");
  if (!rows.length) { tb.innerHTML = '<tr><td colspan="13" class="empty">没有符合条件的文章</td></tr>'; return; }
  tb.innerHTML = rows.map(r => {
    const t = r.title || "(无标题)";
    const title = r.link ? `<a href="${r.link}" target="_blank" rel="noopener">${escapeHtml(t)}</a>` : escapeHtml(t);
    const tag = r.publish_type === 1 ? '<span class="tag pub">发布</span>' : (r.publish_type === 101 ? '<span class="tag mass">群发</span>' : `<span class="tag">${r.publish_type ?? ""}</span>`);
    const cell = (v, digits) => v === null || v === undefined ? '<span class="muted">-</span>' : fmt(v);
    return `<tr>
      <td class="num muted" style="text-align:left">${r.create_date || ""}</td>
      <td class="title-cell">${title}</td>
      <td class="num">${cell(r.read_total)}</td>
      <td class="num">${cell(r.read_7d)}</td>
      <td class="num">${cell(r.content_read)}</td>
      <td class="num">${cell(r.share_uv)}</td>
      <td class="num">${cell(r.wow_uv)}</td>
      <td class="num">${cell(r.like_uv)}</td>
      <td class="num">${cell(r.collect_uv)}</td>
      <td class="num">${cell(r.comment_count)}</td>
      <td class="num">${cell(r.reward_amount)}</td>
      <td class="num">${cell(r.sent_total)}</td>
      <td>${tag}</td>
    </tr>`;
  }).join("");
}
function escapeHtml(s) { return String(s).replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c])); }

function exportCSV() {
  const rows = getRows();
  const head = ["发布时间", "标题", "阅读(发表后30天)", "近7天阅读", "内容分析阅读", "分享", "在看", "点赞", "收藏", "留言", "赞赏(元)", "发送人数", "类型"];
  const esc = v => {
    if (v === null || v === undefined) return "";
    const s = String(v);
    return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  };
  const lines = [head.join(",")];
  rows.forEach(r => {
    const type = r.publish_type === 1 ? "发布" : (r.publish_type === 101 ? "群发" : (r.publish_type ?? ""));
    lines.push([r.create_date, r.title, r.read_total, r.read_7d, r.content_read, r.share_uv, r.wow_uv, r.like_uv,
                r.collect_uv, r.comment_count, r.reward_amount, r.sent_total, type].map(esc).join(","));
  });
  const blob = new Blob(["\ufeff" + lines.join("\r\n")], {type: "text/csv;charset=utf-8"});
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  const today = DATA.generated_at.slice(0, 10).replace(/-/g, "");
  a.download = `公众号文章数据_${today}.csv`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}

document.getElementById("export-csv").addEventListener("click", exportCSV);
document.querySelectorAll(".range-btn").forEach(btn => {
  btn.addEventListener("click", () => {
    document.querySelectorAll(".range-btn").forEach(b => b.classList.remove("active"));
    btn.classList.add("active");
    rangeDays = btn.dataset.range === "all" ? 0 : Number(btn.dataset.range);
    renderRange();
  });
});
document.querySelectorAll("#pub-table th").forEach(th => {
  th.addEventListener("click", () => {
    const k = th.dataset.k;
    if (sortKey === k) sortAsc = !sortAsc; else { sortKey = k; sortAsc = false; }
    renderTable();
  });
});
document.getElementById("q").addEventListener("input", e => { keyword = e.target.value.trim().toLowerCase(); renderTable(); });
document.querySelectorAll(".toolbar button").forEach(btn => {
  btn.addEventListener("click", () => {
    document.querySelectorAll(".toolbar button").forEach(b => b.classList.remove("active"));
    btn.classList.add("active");
    filterMode = btn.dataset.filter;
    renderTable();
  });
});

/* 初始化由 ext.js 在数据加载后调用 boot() */


function boot() {
  drawStatic();
  renderRange();
  renderMessages();
  renderTable();
  renderEngagement();
  renderTiming();
  renderKeywords();
}
