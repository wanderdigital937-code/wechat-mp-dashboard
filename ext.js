/* 采集逻辑与启动：在扩展页面内使用当前浏览器的公众号登录态，只读抓取近30天数据。 */
(function () {
  "use strict";

  var MP = "https://mp.weixin.qq.com";
  var FP = randHex(32);
  var TOKEN = "";
  var running = false;

  /* ---------------- 基础工具 ---------------- */
  function randHex(n) {
    var arr = new Uint8Array(Math.ceil(n / 2));
    crypto.getRandomValues(arr);
    var s = "";
    for (var i = 0; i < arr.length; i++) s += ("0" + arr[i].toString(16)).slice(-2);
    return s.slice(0, n);
  }
  function sleep(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }
  function cnDate(ts) { return new Date((Number(ts) + 8 * 3600) * 1000).toISOString().slice(0, 10); }
  function cnNow() {
    var iso = new Date(Date.now() + 8 * 3600 * 1000).toISOString();
    return {
      date: iso.slice(0, 10),
      time: iso.slice(0, 19).replace("T", " "),
      hm: iso.slice(0, 16).replace("T", " "),
    };
  }
  function toInt(v) {
    if (v === null || v === undefined) return null;
    var s = String(v).trim().replace(/,/g, "");
    if (s === "" || s === "-" || s === "--" || s === "—") return null;
    var n = Math.round(Number(s));
    return isNaN(n) ? null : n;
  }

  /* ---------------- 弹层 ---------------- */
  function showOverlay(title) {
    document.getElementById("ov-title").textContent = title;
    document.getElementById("ov-msg").textContent = "准备中…";
    document.getElementById("ov-bar").style.width = "0%";
    document.getElementById("ov-log").textContent = "";
    document.getElementById("ov-actions").style.display = "none";
    document.getElementById("overlay").style.display = "flex";
  }
  function setProgress(msg, pct) {
    document.getElementById("ov-msg").textContent = msg;
    if (typeof pct === "number") document.getElementById("ov-bar").style.width = Math.max(0, Math.min(100, pct)) + "%";
  }
  function hideOverlay() {
    document.getElementById("overlay").style.display = "none";
  }

  /* ---------------- 登录态 ---------------- */
  async function findToken() {
    var tabs = await chrome.tabs.query({ url: MP + "/*" });
    for (var i = 0; i < tabs.length; i++) {
      var m = (tabs[i].url || "").match(/[?&]token=(\d+)/);
      if (m) return m[1];
    }
    return "";
  }
  async function validateToken(tk) {
    try {
      var r = await fetch(MP + "/cgi-bin/switchacct?action=get_acct_list&fingerprint=" + FP + "&token=" + tk + "&lang=zh_CN&f=json&ajax=1", { credentials: "include", cache: "no-store" });
      var d = await r.json();
      return !!(d && d.biz_list && d.biz_list.list && d.biz_list.list.length && d.biz_list.list[0].username);
    } catch (e) { return false; }
  }
  async function ensureToken(log, prog) {
    var tk = await findToken();
    if (tk) return tk;
    // 没有打开后台标签页时，先尝试复用上次成功保存的 token
    var cached = (await chrome.storage.local.get(["mpToken"])).mpToken || "";
    if (cached && await validateToken(cached)) {
      log("沿用上次登录凭证");
      return cached;
    }
    log("未检测到已登录的公众号后台，正在打开登录页…");
    prog("等待扫码登录公众号后台（最多等待2分钟）…", 2);
    await chrome.tabs.create({ url: MP + "/", active: true });
    var deadline = Date.now() + 120000;
    while (Date.now() < deadline) {
      await sleep(1500);
      tk = await findToken();
      if (tk) {
        log("已检测到登录态");
        return tk;
      }
    }
    throw new Error("等待登录超时。请在打开的页面扫码登录公众号后台，然后再点一次“采集近30天数据”。");
  }

  /* ---------------- 请求 ---------------- */
  async function fetchText(path) {
    var r = await fetch(MP + path, { credentials: "include", cache: "no-store" });
    if (!r.ok) throw new Error("请求失败 HTTP " + r.status);
    return await r.text();
  }
  async function api(path, params) {
    var q = Object.assign({ fingerprint: FP, token: TOKEN, lang: "zh_CN", f: "json", ajax: "1" }, params);
    var parts = [];
    Object.keys(q).forEach(function (k) { parts.push(encodeURIComponent(k) + "=" + encodeURIComponent(String(q[k]))); });
    return await fetchText(path + "?" + parts.join("&"));
  }

  /* ---------------- 发表记录 ---------------- */
  function iterPublished(page) {
    var out = [];
    (page.publish_list || []).forEach(function (rec) {
      var info = rec.publish_info;
      if (typeof info === "string") { try { info = JSON.parse(info); } catch (e) { return; } }
      if (!info || typeof info !== "object") return;
      var sentInfo = info.sent_info || {};
      var sentStatus = info.sent_status || {};
      var msgid = info.msgid || sentInfo.msgid || null;
      (info.appmsgex || []).forEach(function (art) {
        out.push({
          appmsgid: art.appmsgid, itemidx: art.itemidx || 1, msgid: msgid,
          title: art.title || "", digest: art.digest || "", link: art.link || "",
          cover: art.pic_cdn_url_235_1 || art.cover_img || art.cover || "",
          author: art.author_name || "",
          create_time: art.create_time || null, update_time: art.update_time || null,
          publish_type: rec.publish_type || null,
          sent_total: sentStatus.total != null ? sentStatus.total : null,
        });
      });
    });
    return out;
  }
  async function collectPublished() {
    var map = new Map(), begin = 0, total = null, guard = 0;
    while (guard++ < 200) {
      var text = await api("/cgi-bin/appmsgpublish", {
        sub: "list", begin: begin, count: 10, query: "", type: "101_1_102_103", show_type: "",
        free_publish_type: "1_102_103", sub_action: "list_ex", search_card: 0,
      });
      var data = JSON.parse(text);
      if (data.base_resp && data.base_resp.ret !== 0) throw new Error("发表记录接口异常：" + (data.base_resp.err_msg || data.base_resp.ret));
      var page = data.publish_page;
      if (typeof page === "string") page = JSON.parse(page);
      if (total === null) total = page.total_count || 0;
      var rows = iterPublished(page || {});
      if (!rows.length) break;
      rows.forEach(function (r) { map.set(r.appmsgid + "_" + r.itemidx, r); });
      begin += rows.length;
      if (total !== null && begin >= total) break;
    }
    return Array.from(map.values());
  }

  /* ---------------- 内容分析 ---------------- */
  function parseTendency(raw, dailyMap, key) {
    if (!raw || raw.indexOf("_") < 0) return;
    var i = raw.indexOf("_");
    var label = raw.slice(0, i), vals = raw.slice(i + 1).split(",");
    if (!/^\d{8}$/.test(label)) return;
    var endMs = Date.UTC(+label.slice(0, 4), +label.slice(4, 6) - 1, +label.slice(6, 8));
    var n = vals.length;
    if (!dailyMap.has(key)) dailyMap.set(key, {});
    var m = dailyMap.get(key);
    vals.forEach(function (v, idx) {
      var ms = endMs - (n - 1 - idx) * 86400 * 1000;
      m[new Date(ms).toISOString().slice(0, 10)] = parseInt(v, 10) || 0;
    });
  }
  /* ---------------- 历史月份辅助 ---------------- */
  function monthRanges(published) {
    var times = published.map(function (p) { return p.create_time || 0; }).filter(function (t) { return t > 0; });
    if (!times.length) return [];
    var minTs = Math.min.apply(null, times);
    var sd = new Date((minTs + 8 * 3600) * 1000);
    var y = sd.getUTCFullYear(), m = sd.getUTCMonth();
    var td = cnNow().date;
    var cy = +td.slice(0, 4), cm = +td.slice(5, 7) - 1;
    var out = [];
    while (y < cy || (y === cy && m < cm)) {
      var startMs = Date.UTC(y, m, 1);
      var nextMs = Date.UTC(y, m + 1, 1);
      out.push({
        start: new Date(startMs).toISOString().slice(0, 10),
        end: new Date(nextMs - 86400000).toISOString().slice(0, 10),
        beginTs: Math.floor(startMs / 1000),
        endTs: Math.floor(nextMs / 1000) - 1,
      });
      m++; if (m > 11) { m = 0; y++; }
    }
    return out;
  }

  function mergeTendencyRows(data, dayMap, today) {
    var rows = (data.all_article_stat_tendency && data.all_article_stat_tendency.list) || [];
    rows.forEach(function (it) {
      var date = cnDate(it.date);
      if (date >= today) return;
      var key = date + "_" + (it.scene || 0);
      dayMap.set(key, {
        date: date, scene: it.scene || 0, read_uv: it.read_uv || 0, share_uv: it.share_uv || 0,
        source_uv: it.source_uv || 0, collection_uv: it.collection_uv || 0, mass_pv: it.mass_pv || 0,
      });
    });
  }

  async function collectContent(published, history) {
    var endTs = Math.floor(Date.now() / 1000), beginTs = endTs - 30 * 86400;
    var today = cnNow().date;
    var dayMap = new Map();
    var articleMonthly = new Map();
    var months = monthRanges(published);

    // 历史月份：每日趋势 + 分月文章窗口阅读；历史月份数据固定，抓到一次后缓存在本机
    for (var mi = 0; mi < months.length; mi++) {
      var mk = months[mi].start.slice(0, 7);
      if (history.content[mk] && history.monthly[mk]) {
        (history.content[mk] || []).forEach(function (r) { dayMap.set(r.date + "_" + r.scene, r); });
        var mm = history.monthly[mk] || {};
        Object.keys(mm).forEach(function (k) {
          var v = mm[k];
          articleMonthly.set(k, { month: mk, total_read_uv: v });
        });
        continue;
      }
      try {
        var hm = JSON.parse(await api("/misc/appmsganalysis", {
          begin_timestamp: months[mi].beginTs, end_timestamp: months[mi].endTs,
          action: "get_article_stat_tendency_and_source",
        }));
        mergeTendencyRows(hm, dayMap, today);
        var monthRows = [];
        var rowsTmp = (hm.all_article_stat_tendency && hm.all_article_stat_tendency.list) || [];
        rowsTmp.forEach(function (it) {
          var date = cnDate(it.date);
          if (date >= today) return;
          monthRows.push({
            date: date, scene: it.scene || 0, read_uv: it.read_uv || 0, share_uv: it.share_uv || 0,
            source_uv: it.source_uv || 0, collection_uv: it.collection_uv || 0, mass_pv: it.mass_pv || 0,
          });
        });
        var monthArt = {};
        var off2 = 0, guard2 = 0;
        while (guard2++ < 100) {
          var hmList = JSON.parse(await api("/misc/appmsganalysis", {
            action: "get_article_list", begin_timestamp: months[mi].beginTs, end_timestamp: months[mi].endTs,
            article_source: 9999, offset: off2, count: 10,
          }));
          var lst2 = hmList.article_list || [];
          if (!lst2.length) break;
          lst2.forEach(function (a) {
            var key2 = a.msg_id + "_" + a.item_idx;
            monthArt[key2] = a.total_read_uv;
            articleMonthly.set(key2, { month: mk, total_read_uv: a.total_read_uv });
          });
          var nx2 = hmList.next_offset;
          if (!nx2 || nx2 === off2) break;
          off2 = nx2;
        }
        history.content[mk] = monthRows;
        history.monthly[mk] = monthArt;
      } catch (e) { /* 某个月份缺失不阻塞主流程，下次会重试 */ }
    }

    // 近30天趋势
    var t = JSON.parse(await api("/misc/appmsganalysis", {
      begin_timestamp: beginTs, end_timestamp: endTs, action: "get_article_stat_tendency_and_source",
    }));
    mergeTendencyRows(t, dayMap, today);

    var offset = 0, guard = 0, stats = new Map(), daily = new Map();
    while (guard++ < 200) {
      var d = JSON.parse(await api("/misc/appmsganalysis", {
        action: "get_article_list", begin_timestamp: beginTs, end_timestamp: endTs,
        article_source: 9999, offset: offset, count: 10,
      }));
      var lst = d.article_list || [];
      if (!lst.length) break;
      lst.forEach(function (a) {
        var k = a.msg_id + "_" + (a.item_idx || 1);
        stats.set(k, a);
        parseTendency(a.tendency_list, daily, k);
      });
      var nxt = d.next_offset;
      if (!nxt || nxt === offset) break;
      offset = nxt;
    }
    return { dayMap: dayMap, stats: stats, daily: daily, historyMonths: months.length, articleMonthly: articleMonthly };
  }

  /* ---------------- 用户分析 ---------------- */
  var USER_ROW_RE = /date:\s*"(\d{4}-\d{2}-\d{2})"\s*,\s*cancel_user:\s*(\d+)\s*,\s*cumulate_user:\s*(\d+)\s*,\s*netgain_user:\s*(-?\d+)\s*,\s*new_user:\s*(\d+)/g;
  function parseUserHtml(html) {
    var arr = [];
    USER_ROW_RE.lastIndex = 0;
    var m;
    while ((m = USER_ROW_RE.exec(html))) {
      arr.push({ date: m[1], new_user: +m[5], cancel_user: +m[2], netgain_user: +m[4], cumulate_user: +m[3] });
    }
    return arr;
  }
  async function collectUsers(published, history) {
    var map = new Map();
    var html = await fetchText("/misc/useranalysis?token=" + TOKEN + "&lang=zh_CN");
    parseUserHtml(html).forEach(function (r) { map.set(r.date, r); });
    var months = monthRanges(published);
    for (var i = 0; i < months.length; i++) {
      var mk = months[i].start.slice(0, 7);
      if (history.users && history.users[mk]) {
        history.users[mk].forEach(function (r) { map.set(r.date, r); });
        continue;
      }
      try {
        var h2 = await fetchText("/misc/useranalysis?begin_date=" + months[i].start + "&end_date=" + months[i].end + "&token=" + TOKEN + "&lang=zh_CN");
        var rows = parseUserHtml(h2);
        rows.forEach(function (r) { map.set(r.date, r); });
        if (rows.length) history.users[mk] = rows;
      } catch (e) { /* 忽略单个历史月份失败，下次重试 */ }
    }
    return Array.from(map.values()).sort(function (a, b) { return a.date.localeCompare(b.date); });
  }

  /* ---------------- 消息分析 ---------------- */
  function extractBalanced(text, start) {
    var open = text[start];
    var close = open === "{" ? "}" : "]";
    var depth = 0, inStr = false, esc = false;
    for (var i = start; i < text.length; i++) {
      var c = text[i];
      if (inStr) {
        if (esc) esc = false;
        else if (c === "\\") esc = true;
        else if (c === '"') inStr = false;
      } else {
        if (c === '"') inStr = true;
        else if (c === open) depth++;
        else if (c === close) {
          depth--;
          if (depth === 0) return text.slice(start, i + 1);
        }
      }
    }
    return null;
  }
  var MSG_ROW_RE = /date:\s*"([^"]+)"\s*,\s*count:\s*(?:"(\d+)"\s*\*\s*1\s*\|\|\s*0|(\d+))\s*,\s*user:\s*(?:"(\d+)"\s*\*\s*1\s*\|\|\s*0|(\d+))/g;
  function parseMessagesHtml(html) {
    var arr = [];
    var pos = -1, from = 0;
    while (true) {
      var i = html.indexOf("msg_data: [", from);
      if (i < 0) break;
      if (/date:\s*"20/.test(html.slice(i, i + 600))) { pos = i; break; }
      from = i + 1;
    }
    if (pos < 0) return arr;
    var start = html.indexOf("[", pos);
    var block = extractBalanced(html, start);
    if (!block) return arr;
    MSG_ROW_RE.lastIndex = 0;
    var m;
    while ((m = MSG_ROW_RE.exec(block))) {
      arr.push({ date: m[1], count: +(m[2] || m[3] || 0), user: +(m[4] || m[5] || 0) });
    }
    return arr;
  }
  async function collectMessages(published, history) {
    var map = new Map();
    var html = await fetchText("/misc/messageanalysis?type=daily&t=statistics/msg&token=" + TOKEN + "&lang=zh_CN");
    parseMessagesHtml(html).forEach(function (r) { map.set(r.date, r); });
    var months = monthRanges(published);
    for (var i = 0; i < months.length; i++) {
      var mk = months[i].start.slice(0, 7);
      if (history.msgs && history.msgs[mk]) {
        history.msgs[mk].forEach(function (r) { map.set(r.date, r); });
        continue;
      }
      try {
        var h2 = await fetchText("/misc/messageanalysis?type=daily&t=statistics/msg&begin_date=" + months[i].start + "&end_date=" + months[i].end + "&token=" + TOKEN + "&lang=zh_CN");
        var rows = parseMessagesHtml(h2);
        rows.forEach(function (r) { map.set(r.date, r); });
        if (rows.length) history.msgs[mk] = rows;
        else history.msgs[mk] = [];
      } catch (e) { /* 忽略单个历史月份失败，下次重试 */ }
    }
    return Array.from(map.values()).sort(function (a, b) { return a.date.localeCompare(b.date); });
  }

  /* ---------------- 单篇详情 ---------------- */
  async function extractDetail(p) {
    var pubDate = cnDate(p.create_time);
    var url = "/misc/appmsganalysis?action=detailpage&msgid=" + p.appmsgid + "_" + p.itemidx +
      "&publish_date=" + pubDate + "&type=int&pageVersion=1&token=" + TOKEN + "&lang=zh_CN";
    var html = await fetchText(url);
    var pos = html.indexOf("articleData:");
    if (pos < 0) return null;
    var brace = html.indexOf("{", pos);
    if (brace < 0) return null;
    var s = extractBalanced(html, brace);
    if (!s) return null;
    var ad;
    try { ad = JSON.parse(s); } catch (e) { return null; }
    var n = ad.article_data_new || {};
    function num(v) { if (v === null || v === undefined || v === "") return null; var x = Number(v); return isNaN(x) ? null : x; }
    return {
      read_uv: num(n.read_uv),
      avg_read_min: n.avg_article_read_time != null ? Math.round(Number(n.avg_article_read_time) / 60 * 100) / 100 : null,
      new_followers: num(n.follow_after_read_uv),
      listen_full: num(n.listen_uv != null ? n.listen_uv : n.listen_pv),
      share_uv: num(n.share_uv), wow_uv: num(n.zaikan_cnt), like_uv: num(n.like_cnt),
      collect_uv: num(n.collection_uv), comment_count: num(n.comment_cnt),
      reward_amount: n.praise_money != null ? Number(n.praise_money) : null,
      data_updated: cnNow().date, saved_at: Date.now(),
    };
  }

  /* ---------------- 主流程 ---------------- */
  async function collectAll(log, prog) {
    prog("正在检测登录态…", 3);
    TOKEN = await ensureToken(log, prog);
    log("登录态有效");

    prog("正在读取账号信息…", 8);
    var acctData = JSON.parse(await api("/cgi-bin/switchacct", { action: "get_acct_list" }));
    var acct = (((acctData.biz_list || {}).list) || [])[0] || {};
    if (!acct.username) throw new Error("没有拿到账号信息，登录态可能已失效。请重新登录公众号后台后再试。");
    await chrome.storage.local.set({ mpToken: TOKEN });
    log("账号：" + (acct.nickname || "?") + "（" + acct.username + "）");

    prog("正在采集发表记录…", 14);
    var published = await collectPublished();
    log("发表记录：" + published.length + " 篇");

    // 历史月份缓存：抓过一次后保存在本机，后续只拉近30天数据
    var histResp = await chrome.storage.local.get(["mpHistory"]);
    var history = histResp.mpHistory || {};
    if (!history.content) history.content = {};
    if (!history.monthly) history.monthly = {};
    if (!history.users) history.users = {};
    if (!history.msgs) history.msgs = {};

    prog("正在采集内容分析（含历史月份趋势）…", 26);
    var content = await collectContent(published, history);
    log("内容分析：每日趋势 " + content.dayMap.size + " 行（历史月份 " + content.historyMonths + " 个，已缓存），文章 " + content.stats.size + " 篇");

    prog("正在采集用户分析（含历史月份）…", 38);
    var users = await collectUsers(published, history);
    log("用户分析：" + users.length + " 天");

    prog("正在采集消息分析（含历史月份）…", 44);
    var msgs = await collectMessages(published, history);
    log("消息分析：" + msgs.length + " 条日期记录");
    await chrome.storage.local.set({ mpHistory: history });

    // 单篇详情：只刷新近30天发布的文章；同一天已成功抓过则直接用缓存
    var cacheResp = await chrome.storage.local.get(["mpDetails", "mpDetailMeta"]);
    var cache = cacheResp.mpDetails || {};
    var detailMeta = cacheResp.mpDetailMeta || {};
    var todayStr = cnNow().date;
    var cutoff = Math.floor(Date.now() / 1000) - 30 * 86400;
    var todo = detailMeta.last_success_date === todayStr ? [] :
      published.filter(function (p) { return p.create_time && p.create_time >= cutoff; });
    todo.sort(function (a, b) { return (b.create_time || 0) - (a.create_time || 0); });
    if (detailMeta.last_success_date === todayStr) log("单篇详情今日已抓取过，直接使用本地缓存");
    else log("单篇详情抓取 " + todo.length + " 篇（仅近30天发布的文章）");
    var failedDetail = 0, consecutiveFail = 0;
    for (var i = 0; i < todo.length; i++) {
      var p = todo[i], k = p.appmsgid + "_" + p.itemidx;
      var d = null;
      for (var attempt = 0; attempt < 2 && !d; attempt++) {
        if (attempt > 0) await sleep(2500);
        try { d = await extractDetail(p); } catch (e2) { d = null; }
      }
      if (d) {
        cache[k] = d;
        consecutiveFail = 0;
      } else {
        failedDetail++;
        consecutiveFail++;
        if (consecutiveFail >= 3) {
          log("详情接口暂时受限（系统错误），已跳过剩余详情抓取并保留已有数据，稍后可再试。");
          break;
        }
        if (!cache[k] || cache[k].read_uv == null) {
          cache[k] = cache[k] || {
            read_uv: null, share_uv: null, wow_uv: null, like_uv: null, collect_uv: null,
            comment_count: null, reward_amount: null, avg_read_min: null, new_followers: null,
            listen_full: null, data_updated: "", saved_at: Date.now(),
          };
        }
      }
      if (i % 4 === 0 || i === todo.length - 1) {
        prog("正在抓取单篇详情 " + (i + 1) + "/" + todo.length + "…", 48 + Math.round((i + 1) / Math.max(1, todo.length) * 44));
      }
      await sleep(320 + Math.floor(Math.random() * 180));
    }
    if (failedDetail) log("详情抓取失败 " + failedDetail + " 篇（已保留原有数据）");
    if (todo.length) {
      if (failedDetail === 0) {
        detailMeta.last_success_date = todayStr;
        await chrome.storage.local.set({ mpDetailMeta: detailMeta });
      }
      await chrome.storage.local.set({ mpDetails: cache });
    }

    prog("正在整理数据…", 96);
    var contentRows = Array.from(content.dayMap.values()).sort(function (a, b) {
      return a.date.localeCompare(b.date) || a.scene - b.scene;
    });
    var mainContent = contentRows.filter(function (r) { return r.scene === 9999; }).map(function (r) {
      return { date: r.date, read_uv: r.read_uv, share_uv: r.share_uv, collection_uv: r.collection_uv };
    });
    var scenesDaily = contentRows.filter(function (r) { return r.scene !== 9999; }).map(function (r) {
      return { date: r.date, scene: r.scene, read_uv: r.read_uv };
    });
    var latestDate = mainContent.length ? mainContent[mainContent.length - 1].date : cnNow().date;
    var cutoff7 = new Date(Date.parse(latestDate + "T00:00:00Z") - 6 * 86400 * 1000).toISOString().slice(0, 10);

    var pub = published.map(function (p) {
      var k = p.appmsgid + "_" + p.itemidx;
      var d = cache[k] || {};
      var st = content.stats.get(k);
      var am = content.articleMonthly.get(k);
      var dm = content.daily.get(k) || {};
      var sum7 = 0, has7 = false;
      Object.keys(dm).forEach(function (dt) { if (dt >= cutoff7) { sum7 += dm[dt] || 0; has7 = true; } });
      var contentRead = st && st.total_read_uv != null ? st.total_read_uv : (am && am.total_read_uv != null ? am.total_read_uv : null);
      return {
        appmsgid: p.appmsgid, itemidx: p.itemidx, msgid: p.msgid, title: p.title, link: p.link,
        create_time: p.create_time, publish_type: p.publish_type, sent_total: p.sent_total,
        create_date: p.create_time ? cnDate(p.create_time) : "",
        read_total: d.read_uv != null ? d.read_uv : null,
        share_uv: d.share_uv != null ? d.share_uv : null,
        wow_uv: d.wow_uv != null ? d.wow_uv : null,
        like_uv: d.like_uv != null ? d.like_uv : null,
        collect_uv: d.collect_uv != null ? d.collect_uv : null,
        comment_count: d.comment_count != null ? d.comment_count : null,
        reward_amount: d.reward_amount != null ? d.reward_amount : null,
        avg_read_min: d.avg_read_min != null ? d.avg_read_min : null,
        new_followers: d.new_followers != null ? d.new_followers : null,
        content_read: contentRead,
        read_30d: st && st.total_read_uv != null ? st.total_read_uv : null,
        read_7d: has7 ? sum7 : null,
      };
    });
    pub.sort(function (a, b) { return (b.create_time || 0) - (a.create_time || 0); });

    var now = cnNow();
    var data = {
      meta: { nickname: acct.nickname || "", username: acct.username || "", acct_type: acct.acct_type || "", last_run: now.time },
      generated_at: now.hm,
      content: mainContent, scenes_daily: scenesDaily, users: users, msgs: msgs, published: pub,
    };
    await chrome.storage.local.set({ mpData: data });
    DATA = data;
    document.getElementById("empty-banner").style.display = "none";
    document.getElementById("app-body").style.display = "";
    boot();
    return data;
  }

  async function startCollect() {
    if (running) return;
    running = true;
    var btn = document.getElementById("btn-collect");
    btn.disabled = true;
    showOverlay("正在采集近30天数据…");
    var lines = [];
    var log = function (s) {
      lines.push(s);
      var el = document.getElementById("ov-log");
      el.textContent = lines.slice(-6).join("\n");
      el.scrollTop = el.scrollHeight;
    };
    try {
      await collectAll(log, setProgress);
      hideOverlay();
      running = false;
      btn.disabled = false;
    } catch (err) {
      running = false;
      btn.disabled = false;
      document.getElementById("ov-title").textContent = "采集没有完成";
      setProgress("失败原因：" + (err && err.message ? err.message : String(err)), 0);
      document.getElementById("ov-actions").style.display = "";
    }
  }

  /* ---------------- 启动 ---------------- */
  async function init() {
    document.getElementById("btn-collect").addEventListener("click", startCollect);
    document.getElementById("empty-collect-btn").addEventListener("click", startCollect);
    document.getElementById("ov-close").addEventListener("click", hideOverlay);

    var stored = await chrome.storage.local.get(["mpData"]);
    if (stored.mpData) {
      DATA = stored.mpData;
      document.getElementById("empty-banner").style.display = "none";
      document.getElementById("app-body").style.display = "";
      boot();
    } else {
      document.getElementById("empty-banner").style.display = "";
      document.getElementById("app-body").style.display = "none";
    }
    var params = new URLSearchParams(location.search);
    if (params.get("collect") === "1") startCollect();
  }

  init();
})();
