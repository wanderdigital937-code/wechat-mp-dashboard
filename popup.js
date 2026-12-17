/* Popup：检测登录态、打开看板/触发采集 */
const MP_TAB_PATTERN = "https://mp.weixin.qq.com/*";

function findTokenInTabs(tabs) {
  for (const t of tabs) {
    const m = (t.url || "").match(/[?&]token=(\d+)/);
    if (m) return m[1];
  }
  return "";
}

async function refreshStatus() {
  const status = document.getElementById("status");
  const [tabs, stored] = await Promise.all([
    chrome.tabs.query({ url: MP_TAB_PATTERN }),
    chrome.storage.local.get(["mpData", "mpDetails"]),
  ]);
  const token = findTokenInTabs(tabs);
  if (token) {
    status.className = "status ok";
    status.textContent = "已检测到公众号后台登录态，可以一键采集。";
  } else {
    const anyMp = tabs.length > 0;
    status.className = "status warn";
    status.textContent = anyMp
      ? "检测到公众号后台标签页，但未找到登录 token；请在后台页面正常登录后重试。"
      : "未检测到公众号后台登录态。点“一键采集”后会自动打开后台，扫码登录即可。";
  }
  const meta = document.getElementById("meta");
  const parts = [];
  if (stored.mpData && stored.mpData.generated_at) {
    const name = (stored.mpData.meta && stored.mpData.meta.nickname) || "公众号";
    parts.push(`上次采集：${name} · ${stored.mpData.generated_at}`);
    parts.push(`已收录 ${stored.mpData.published ? stored.mpData.published.length : 0} 篇文章`);
  } else {
    parts.push("还没有采集过数据。");
  }
  meta.textContent = parts.join("  ");
  return token;
}

function openDashboard(collect) {
  const url = chrome.runtime.getURL("dashboard.html") + (collect ? "?collect=1" : "");
  chrome.tabs.create({ url: url, active: true });
  window.close();
}

document.getElementById("btn-collect").addEventListener("click", () => openDashboard(true));
document.getElementById("btn-dashboard").addEventListener("click", () => openDashboard(false));
document.getElementById("btn-open-mp").addEventListener("click", () => {
  chrome.tabs.create({ url: "https://mp.weixin.qq.com/", active: true });
  window.close();
});
refreshStatus();
