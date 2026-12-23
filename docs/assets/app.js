/* GoalScope static dashboard — zero dependencies */

const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));
let uid = 0;

const state = {
  meta: null,
  matches: [],
  matchShots: {},
  players: [],
  playerShots: {},
  teams: [],
  model: null,
  briefs: {},
  dq: null,
  compareId: null,
  tab: "overview",
  matchComp: "euro2024",
  matchId: null,
  playerComp: "euro2024",
  playerTeam: "ALL",
  playerSort: "xGxA90",
  playerQuery: "",
  minMinutes: true,
  playerId: null,
  teamComp: "euro2024",
  team: "Spain",
};

const TABS = {
  overview: {
    kicker: "OVERVIEW",
    title: "三分钟读懂",
    hint: "从数据到模型，再到可以点开的比赛、球员和球队。",
  },
  matches: {
    kicker: "MATCH REVIEW",
    title: "比赛复盘",
    hint: "每一场都有射门图与累计 xG：谁创造了更好的机会，谁把握住了？",
  },
  players: {
    kicker: "SCOUTING",
    title: "球员球探",
    hint: "按 xG/90、xA/90、SCA/90 等指标筛选；点击球员查看他的每一次射门。",
  },
  teams: {
    kicker: "TEAM STYLE",
    title: "球队风格",
    hint: "xG 进攻与防守的二维地图，加上赛事内百分位雷达图。",
  },
  model: {
    kicker: "METHODOLOGY",
    title: "模型方法",
    hint: "自建 xG 的三档模型、360° 消融、外部验证与解释边界。",
  },
  data: {
    kicker: "DATA & SQL",
    title: "数据口径",
    hint: "对账结果、指标定义与 15 条 DuckDB SQL 校验。",
  },
};

const COMP_CN = { euro2024: "欧洲杯 2024", wc2022: "世界杯 2022" };
const STAGE_CN = {
  "Group Stage": "小组赛",
  "Round of 16": "1/8 决赛",
  "Quarter-finals": "1/4 决赛",
  "Semi-finals": "半决赛",
  "Final": "决赛",
  "Third Place Play-off": "季军赛",
  "3rd Place Final": "季军赛",
};

function esc(value) {
  return String(value ?? "").replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[ch]));
}
const num = (v, d = 2) => (v === null || v === undefined || Number.isNaN(Number(v)) ? "—" : Number(v).toFixed(d));
const int = (v) => (v === null || v === undefined || Number.isNaN(Number(v)) ? "—" : Math.round(Number(v)).toLocaleString("en-US"));
const signed = (v, d = 2) => (v > 0 ? "+" : "") + num(v, d);

function stageCn(s) {
  return STAGE_CN[s] || s || "";
}

/* ---------- tooltip + global delegation ---------- */
const tooltip = $("#tooltip");
function showTip(html, ev) {
  tooltip.innerHTML = html;
  tooltip.classList.add("show");
  moveTip(ev);
}
function moveTip(ev) {
  const pad = 14;
  const rect = tooltip.getBoundingClientRect();
  let x = ev.clientX + pad;
  let y = ev.clientY + pad;
  if (x + rect.width > window.innerWidth - 8) x = ev.clientX - rect.width - pad;
  if (y + rect.height > window.innerHeight - 8) y = ev.clientY - rect.height - pad;
  tooltip.style.left = `${Math.max(6, x)}px`;
  tooltip.style.top = `${Math.max(6, y)}px`;
}
function hideTip() {
  tooltip.classList.remove("show");
}
document.addEventListener("mouseover", (ev) => {
  const el = ev.target.closest("[data-tip]");
  if (el) showTip(el.getAttribute("data-tip"), ev);
});
document.addEventListener("mousemove", (ev) => {
  if (tooltip.classList.contains("show")) moveTip(ev);
});
document.addEventListener("mouseout", (ev) => {
  if (ev.target.closest("[data-tip]")) hideTip();
});

/* ---------- tab switching ---------- */
function switchTab(name, scroll = true) {
  if (!TABS[name]) return;
  state.tab = name;
  $$(".pane").forEach((p) => p.classList.toggle("active", p.id === `pane-${name}`));
  $$("[data-tab]").forEach((b) => b.classList.toggle("active", b.dataset.tab === name));
  const t = TABS[name];
  $("#paneKicker").textContent = t.kicker;
  $("#paneTitle").textContent = t.title;
  $("#paneHint").textContent = t.hint;
  if (location.hash !== `#${name}`) history.replaceState(null, "", `#${name}`);
  if (scroll) $("#workspace").scrollIntoView({ behavior: "smooth", block: "start" });
}

/* ---------- pitch (attacking third, vertical) ---------- */
function pitchSVG(shotObjs, opts = {}) {
  const W = 520;
  const H = 440;
  const scale = 5.4;
  const x0 = 52;
  const goalY = 96;
  const px = (y) => x0 + y * scale;
  const py = (x) => goalY + (120 - x) * scale;
  const cid = `pitchclip${++uid}`;
  const mode = opts.mode || "match";
  const homeName = opts.homeName || "主队";
  const awayName = opts.awayName || "客队";
  const homeColor = "#e25f2d";
  const awayColor = "#2b8ea3";

  let s = `<svg viewBox="0 0 ${W} ${H}" class="pitch-svg" role="img" aria-label="射门图">`;
  s += `<defs><clipPath id="${cid}"><rect x="${x0 - 2}" y="${goalY}" width="${80 * scale + 4}" height="${420 - goalY + 4}" rx="2"/></clipPath></defs>`;
  s += `<rect width="${W}" height="${H}" rx="18" fill="#0c3b2b"/>`;
  let g = "";
  for (let i = 0; i < 7; i++) {
    const yTop = goalY + i * 46.5;
    g += `<rect x="${x0 - 2}" y="${yTop}" width="${80 * scale + 4}" height="46.5" fill="${i % 2 ? "#104a35" : "#0d412f"}"/>`;
  }
  g += `<g fill="none" stroke="#f6f3ea" stroke-opacity="0.34" stroke-width="1.6">`;
  g += `<rect x="${x0}" y="${goalY}" width="${80 * scale}" height="${420 - goalY}"/>`;
  g += `<rect x="${px(18)}" y="${goalY}" width="${44 * scale}" height="${py(102) - goalY}"/>`;
  g += `<rect x="${px(30)}" y="${goalY}" width="${20 * scale}" height="${py(114) - goalY}"/>`;
  g += `<circle cx="${px(40)}" cy="${py(108)}" r="3" fill="#f6f3ea" stroke="none"/>`;
  const arcR = 9.15 * scale;
  const arcDy = py(102) - py(108);
  const arcDx = Math.sqrt(Math.max(0, arcR * arcR - arcDy * arcDy));
  g += `<path d="M ${px(40) - arcDx} ${py(102)} A ${arcR} ${arcR} 0 0 0 ${px(40) + arcDx} ${py(102)}"/>`;
  g += `</g>`;
  // goal + net
  const goalLeft = px(36);
  const goalRight = px(44);
  g += `<g fill="none" stroke="#ffffff" stroke-opacity="0.72" stroke-width="1.5">`;
  g += `<rect x="${goalLeft}" y="${goalY - 22}" width="${goalRight - goalLeft}" height="22"/>`;
  for (let i = 1; i < 4; i++) g += `<line x1="${goalLeft + ((goalRight - goalLeft) * i) / 4}" y1="${goalY - 22}" x2="${goalLeft + ((goalRight - goalLeft) * i) / 4}" y2="${goalY}"/>`;
  for (let i = 1; i < 3; i++) g += `<line x1="${goalLeft}" y1="${goalY - 22 + (22 * i) / 3}" x2="${goalRight}" y2="${goalY - 22 + (22 * i) / 3}"/>`;
  g += `</g>`;

  // shots: non-goals first, goals on top
  const drawOrder = [...shotObjs].sort((a, b) => (a.goal === b.goal ? 0 : a.goal ? 1 : -1));
  for (const shot of drawOrder) {
    const cx = px(shot.y);
    const cy = py(shot.x);
    const r = Math.max(4.2, 3.8 + Math.sqrt(Math.max(0, shot.xg)) * 13.5);
    let color = homeColor;
    if (mode === "match") color = shot.side === 0 ? homeColor : awayColor;
    const name = mode === "match" ? (shot.side === 0 ? homeName : awayName) : (shot.player || "");
    const tip = `<b>${esc(shot.player || "—")}</b> · ${Math.floor(shot.t)}'<br>xG ${num(shot.xg, 3)} · ${shot.goal ? "进球" : "未进"}${shot.body ? ` · ${esc(shot.body)}` : ""}<br>${esc(name)}`;
    const common = `data-tip="${tip}"`;
    if (shot.goal) {
      g += `<circle cx="${cx.toFixed(1)}" cy="${cy.toFixed(1)}" r="${(r + 3).toFixed(1)}" fill="none" stroke="${color}" stroke-width="1.5" opacity="0.7" ${common}/>`;
      g += `<circle cx="${cx.toFixed(1)}" cy="${cy.toFixed(1)}" r="${r.toFixed(1)}" fill="${color}" fill-opacity="0.96" stroke="#fff8ef" stroke-width="1.7" ${common}/>`;
    } else {
      g += `<circle cx="${cx.toFixed(1)}" cy="${cy.toFixed(1)}" r="${r.toFixed(1)}" fill="${color}" fill-opacity="0.28" stroke="${color}" stroke-width="1.4" ${common}/>`;
    }
  }
  s += `<g clip-path="url(#${cid})">${g}</g>`;
  s += `<g opacity="0.8"><line x1="26" y1="408" x2="26" y2="380" stroke="#f6f3ea" stroke-width="1.5"/><path d="M 22 386 L 26 379 L 30 386" fill="none" stroke="#f6f3ea" stroke-width="1.5"/><text x="26" y="424" text-anchor="middle" font-size="9.5" fill="#f6f3ea" opacity="0.78" font-family="Segoe UI, sans-serif">进攻</text></g>`;
  s += `<text x="${W - 18}" y="26" text-anchor="end" font-size="10.5" fill="#f6f3ea" opacity="0.55" font-family="Segoe UI, sans-serif">${mode === "match" ? `${homeName} vs ${awayName}` : "球员射门图"}</text>`;
  s += `</svg>`;
  return s;
}

/* ---------- matches ---------- */
function renderMatchControl() {
  const compSel = $("#matchComp");
  compSel.innerHTML = Object.entries(COMP_CN).map(([k, v]) => `<option value="${k}">${v}</option>`).join("");
  compSel.value = state.matchComp;
  fillMatchSelect();
}
function matchesForComp(comp) {
  return state.matches.filter((m) => m.comp === comp).sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a.id - b.id));
}
function fillMatchSelect() {
  const list = matchesForComp(state.matchComp);
  if (!list.find((m) => m.id === state.matchId)) {
    const final = list.find((m) => m.stage === "Final");
    state.matchId = (final || list[list.length - 1]).id;
  }
  const sel = $("#matchSelect");
  sel.innerHTML = list
    .map((m) => `<option value="${m.id}">${m.date.slice(5)} · ${stageCn(m.stage)} · ${m.hc} ${m.hs}–${m.as} ${m.ac}</option>`)
    .join("");
  sel.value = String(state.matchId);
}
function cmpRow(name, lv, rv, left, right, fmt = (v) => num(v, 2), note = "") {
  const a = Number(left) || 0;
  const b = Number(right) || 0;
  const total = a + b;
  const lp = total > 0 ? (a / total) * 100 : 50;
  return `<div class="cmp-row"><div class="lv">${fmt(left)}</div><div><div class="cmp-name">${name}${note ? ` · ${note}` : ""}</div><div class="cmp-track"><div class="l" style="width:${lp}%"></div><div class="r" style="width:${100 - lp}%"></div></div></div><div class="rv">${fmt(right)}</div></div>`;
}
function renderMatch() {
  const data = state.matchShots[String(state.matchId)];
  const info = state.matches.find((m) => m.id === Number(state.matchId));
  if (!data || !info) return;
  $("#matchMeta").innerHTML = `<span>${info.date}</span><span>${stageCn(info.stage)}</span>${info.stadium ? `<span>${esc(info.stadium)}</span>` : ""}<span>${COMP_CN[info.comp]}</span>`;
  const shots = data.shots.map((s) => ({ t: s[0], x: s[1], y: s[2], xg: s[3], goal: s[4], player: s[5], side: s[6], body: s[7] }));
  $("#matchPitch").innerHTML = pitchSVG(shots, { mode: "match", homeName: data.hc, awayName: data.ac });
  $("#pitchLegend").innerHTML = `
    <span><i style="background:var(--coral)"></i>${esc(data.hc)} ${data.hs}</span>
    <span><i style="background:var(--teal)"></i>${esc(data.ac)} ${data.as}</span>
    <span><i class="hollow"></i>未进</span>
    <span><i class="ring"></i>进球</span>
    <span>圆面积随 xG 增大 · 点按查看细节</span>`;

  const hPct = data.hsT?.pp;
  const aPct = data.asT?.pp;
  const hShots = data.hsh ?? info.hsh ?? 0;
  const aShots = data.ash ?? info.ash ?? 0;
  const hPerShot = hShots ? data.hx / hShots : null;
  const aPerShot = aShots ? data.ax / aShots : null;
  const rows = [
    cmpRow("射门", hShots, aShots, hShots, aShots, (v) => num(v, 0)),
    cmpRow("大机会（xG ≥ 0.3）", data.hb ?? info.hb, data.ab ?? info.ab, data.hb ?? info.hb, data.ab ?? info.ab, (v) => num(v, 0)),
    cmpRow("每脚射门 xG", hPerShot, aPerShot, hPerShot, aPerShot, (v) => num(v, 3)),
    cmpRow("传球成功率", hPct, aPct, hPct, aPct, (v) => (v == null ? "—" : `${num(v, 1)}%`)),
    cmpRow("高位夺回", data.hsT?.ht, data.asT?.ht, data.hsT?.ht, data.asT?.ht, (v) => num(v ?? 0, 0)),
  ].join("");
  $("#matchScore").innerHTML = `
    <div class="score-teams">
      <div class="score-team"><div class="cn">${esc(data.hc)}</div><div class="en">${esc(data.h)}</div></div>
      <div class="score-mid"><div class="score">${data.hs}–${data.as}</div><div class="stage">${stageCn(info.stage)}</div></div>
      <div class="score-team away"><div class="cn">${esc(data.ac)}</div><div class="en">${esc(data.a)}</div></div>
    </div>
    <div class="xg-line">
      <div><div class="v">${num(data.hx, 2)}</div><div class="lbl">xG</div></div>
      <div class="lbl">机会质量</div>
      <div><div class="v">${num(data.ax, 2)}</div><div class="lbl">xG</div></div>
    </div>
    ${rows}
    <div class="match-notes">xG 与射门图使用 StatsBomb 口径（含点球）。高位夺回 = 在对手球门 40 码区域内夺回球权；低 xG 赢球不等于“运气好”，高 xG 也不等于应得胜利。</div>`;
  $("#matchRace").innerHTML = raceSVG(data);
  $("#raceSub").textContent = `全场累计 · 终值 ${num(data.hx, 2)} – ${num(data.ax, 2)}`;
  const b = state.briefs ? state.briefs[String(state.matchId)] : null;
  $("#matchBrief").innerHTML = b
    ? `<div class="brief-head"><span class="brief-tag">${esc(b.tag)}</span><span class="small-note">自动简报 · 基于 xG 与事件统计</span><button class="btn ghost small no-print" data-print="match">打印 / 导出 PDF</button></div>
       <h3>${esc(b.headline)}</h3><p class="brief-body">${esc(b.body)}</p>
       <ul>${b.bullets.map((x) => `<li>${esc(x)}</li>`).join("")}</ul>
       <p class="small-note">${esc(b.note)}</p>`
    : "";
}
function raceSVG(data) {
  const cum = data.cum;
  const W = 960;
  const H = 300;
  const L = 50;
  const R = 84;
  const T = 20;
  const B = 38;
  const last = cum[cum.length - 1];
  const maxT = Math.max(90, Math.ceil(last[0] / 5) * 5);
  const maxY = Math.max(1, Math.ceil(Math.max(last[1], last[2]) * 2) / 2);
  const x = (t) => L + (t / maxT) * (W - L - R);
  const y = (v) => T + (1 - v / maxY) * (H - T - B);
  let s = `<svg viewBox="0 0 ${W} ${H}" class="race-svg" role="img" aria-label="累计 xG 走势">`;
  // horizontal grid
  for (let i = 0; i <= 4; i++) {
    const v = (maxY * i) / 4;
    s += `<line x1="${L}" x2="${W - R}" y1="${y(v)}" y2="${y(v)}" class="grid-line"/>`;
    s += `<text x="${L - 8}" y="${y(v) + 3}" text-anchor="end" class="axis-text">${num(v, 1)}</text>`;
  }
  const tickStep = maxT > 100 ? 30 : 15;
  for (let t = 0; t <= maxT; t += tickStep) {
    s += `<line x1="${x(t)}" x2="${x(t)}" y1="${H - B}" y2="${H - B + 4}" class="axis-line"/>`;
    s += `<text x="${x(t)}" y="${H - B + 18}" text-anchor="middle" class="axis-text">${t}'</text>`;
  }
  s += `<line x1="${L}" x2="${W - R}" y1="${H - B}" y2="${H - B}" class="axis-line"/>`;
  s += `<text x="${W / 2}" y="${H - 6}" text-anchor="middle" class="axis-title">比赛时间（分钟）</text>`;
  s += `<text x="${L - 36}" y="${T + 4}" class="axis-title" transform="rotate(-90 ${L - 36} ${T + 4})" text-anchor="end">累计 xG</text>`;
  // steps
  function stepPath(idx, color) {
    let d = `M ${x(cum[0][0])} ${y(cum[0][idx])}`;
    for (let i = 1; i < cum.length; i++) {
      d += ` L ${x(cum[i][0])} ${y(cum[i - 1][idx])} L ${x(cum[i][0])} ${y(cum[i][idx])}`;
    }
    return `<path d="${d}" fill="none" stroke="${color}" stroke-width="2.2" stroke-linejoin="round" stroke-linecap="round"/>`;
  }
  s += stepPath(1, "var(--coral)");
  s += stepPath(2, "var(--teal)");
  // goal markers
  const shots = data.shots;
  for (let i = 0; i < shots.length; i++) {
    const sh = shots[i];
    if (!sh[4]) continue;
    const side = sh[6];
    const cy = cum[i + 1][1 + side];
    s += `<circle cx="${x(cum[i + 1][0])}" cy="${y(cy)}" r="4" fill="${side === 0 ? "var(--coral)" : "var(--teal)"}" stroke="#fff" stroke-width="1.3" data-tip="${esc(sh[5])} ${Math.floor(sh[0])}' 进球"/>`;
  }
  // end labels
  const hEndY = y(last[1]);
  const aEndY = y(last[2]);
  s += `<text x="${x(last[0]) + 8}" y="${hEndY + 4}" font-size="11.5" font-weight="700" fill="var(--coral)">${esc(data.hc)} ${num(last[1], 2)}</text>`;
  s += `<text x="${x(last[0]) + 8}" y="${aEndY + 4}" font-size="11.5" font-weight="700" fill="var(--teal)">${esc(data.ac)} ${num(last[2], 2)}</text>`;
  s += `</svg>`;
  return s;
}

/* ---------- players ---------- */
function playerTeamOptions() {
  const teams = Array.from(new Set(state.players.filter((p) => p.comp === state.playerComp).map((p) => p.team))).sort();
  const sel = $("#playerTeam");
  sel.innerHTML = `<option value="ALL">全部球队</option>` + teams.map((t) => `<option value="${esc(t)}">${esc(state.players.find((p) => p.comp === state.playerComp && p.team === t)?.teamCn || t)}</option>`).join("");
  sel.value = state.playerTeam;
  if (sel.value !== state.playerTeam) { state.playerTeam = "ALL"; sel.value = "ALL"; }
}
function renderPlayerControls() {
  const compSel = $("#playerComp");
  compSel.innerHTML = Object.entries(COMP_CN).map(([k, v]) => `<option value="${k}">${v}</option>`).join("");
  compSel.value = state.playerComp;
  playerTeamOptions();
  $("#playerSort").value = state.playerSort;
  $("#minMinToggle").checked = state.minMinutes;
  $("#playerSearch").value = state.playerQuery;
}
function filteredPlayers() {
  const q = state.playerQuery.trim().toLowerCase();
  let list = state.players.filter((p) => p.comp === state.playerComp);
  if (state.playerTeam !== "ALL") list = list.filter((p) => p.team === state.playerTeam);
  if (state.minMinutes) list = list.filter((p) => (p.min || 0) >= 270);
  if (q) list = list.filter((p) => `${p.name} ${p.team} ${p.teamCn} ${p.position || ""} ${p.pos}`.toLowerCase().includes(q));
  const key = state.playerSort;
  list.sort((a, b) => (Number(b[key]) || 0) - (Number(a[key]) || 0));
  return list;
}
function renderPlayerList() {
  const list = filteredPlayers();
  $("#playerCount").textContent = `${list.length} 名球员`;
  if (!list.find((p) => p.id === state.playerId)) {
    state.playerId = list.length ? list[0].id : null;
  }
  const rows = list.slice(0, 120).map((p, i) => `
    <tr data-id="${esc(p.id)}" class="${p.id === state.playerId ? "selected" : ""}">
      <td class="left rank">${i + 1}</td>
      <td class="left"><span class="pname">${esc(p.name)}</span></td>
      <td class="left"><span class="pteam">${esc(p.teamCn || p.team)}</span></td>
      <td class="left"><span class="pteam">${esc(p.pos || "")}</span></td>
      <td>${num(p.min, 0)}</td>
      <td>${num(p.G, 0)}</td>
      <td>${num(p.xG, 2)}</td>
      <td>${num(p.xA, 2)}</td>
      <td><b>${num(p.xGxA90, 2)}</b></td>
      <td>${num(p.SCA90, 2)}</td>
    </tr>`).join("");
  const more = list.length > 120 ? `<div class="small-note" style="padding:10px 8px 2px">仅显示前 120 条（共 ${list.length} 条）——用搜索或筛选缩小范围。</div>` : "";
  $("#playerTable").innerHTML = `
    <table class="player-table">
      <thead><tr>
        <th class="left" style="cursor:default">#</th><th class="left" style="cursor:default">球员</th><th class="left" style="cursor:default">球队</th><th class="left" style="cursor:default">位置</th>
        <th data-sort="min">分钟</th><th data-sort="G">进球</th><th data-sort="xG">xG</th><th data-sort="xA">xA</th><th data-sort="xGxA90">xG+xA/90</th><th data-sort="SCA90">SCA/90</th>
      </tr></thead>
      <tbody>${rows || `<tr><td colspan="10" class="left" style="padding:20px">没有符合筛选条件的球员</td></tr>`}</tbody>
    </table>${more}`;
  renderPlayerDetail();
}
function renderPlayerDetail() {
  const p = state.players.find((x) => x.id === state.playerId);
  const box = $("#playerDetail");
  if (!p) { box.innerHTML = `<div class="small-note">选择一名球员查看详情。</div>`; return; }
  if (state.compareId === p.id) state.compareId = null;
  const cmp = state.compareId ? state.players.find((x) => x.id === state.compareId && x.comp === p.comp) : null;
  if (!cmp) state.compareId = null;
  const raw = state.playerShots[p.id] || [];
  const shots = raw.map((s) => ({ t: s[0], x: s[1], y: s[2], xg: s[3], goal: s[4] }));
  const ci = p.ciLow != null ? `95% CI [${num(p.ciLow, 2)}, ${num(p.ciHigh, 2)}] · 按比赛 bootstrap 2,000 次` : "出场不足 270 分钟，未计算区间";
  const pctLabels = [["xg_p90", "xG / 90"], ["xa_p90", "xA / 90"], ["xg_xa_p90", "xG+xA / 90"], ["sca_p90", "SCA / 90"], ["shots_p90", "射门 / 90"], ["xg_per_shot", "每射 xG"], ["progressive_passes_p90", "推进传球 / 90"], ["pressures_p90", "压迫 / 90"]];
  const pctBars = p.pct ? pctLabels.filter(([k]) => p.pct[k] != null).map(([k, l]) => `<div class="pct-bar-row"><span class="lbl">${l}</span><div class="pct-track"><div class="pct-fill" style="width:${Math.max(2, p.pct[k])}%"></div></div><span class="val">${Math.round(p.pct[k])}</span></div>`).join("") : "";
  const sims = (p.similar || []).map((s) => `<button class="sim-chip" data-similar="${esc(s.id)}">${esc(s.name)}<small>${num(s.similarity * 100, 0)}%</small></button>`).join("");
  const candidates = state.players.filter((x) => x.comp === p.comp && (x.min || 0) >= 270 && x.id !== p.id).sort((a, b) => b.xGxA90 - a.xGxA90);
  const options = candidates.map((x) => `<option value="${esc(x.id)}" ${x.id === state.compareId ? "selected" : ""}>${esc(x.name)} · ${esc(x.teamCn || x.team)}</option>`).join("");
  const shots90 = (x) => (x.min ? (x.S / x.min) * 90 : null);
  const cmpDefs = [["出场分钟", p.min, cmp?.min, 0, false], ["xG / 90", p.xG90, cmp?.xG90, 2], ["xA / 90", p.xA90, cmp?.xA90, 2], ["xG+xA / 90", p.xGxA90, cmp?.xGxA90, 2], ["SCA / 90", p.SCA90, cmp?.SCA90, 2], ["射门 / 90", shots90(p), cmp ? shots90(cmp) : null, 1], ["每射 xG", p.xGperS, cmp?.xGperS, 3], ["压迫 / 90", p.press90, cmp?.press90, 1], ["推进传球 / 90", p.progP90, cmp?.progP90, 1]];
  const cmpRows = cmpDefs.map(([label, a, b, d, noWin]) => {
    let wa = "", wb = "";
    if (cmp && !noWin && a != null && b != null) { if (a > b + 1e-9) wa = "win"; else if (b > a + 1e-9) wb = "win"; }
    return `<tr><td>${label}</td><td class="${wa}">${a == null ? "—" : num(a, d)}</td><td class="${wb}">${b == null ? "—" : num(b, d)}</td></tr>`;
  }).join("");
  box.innerHTML = `
    <div class="pd-head">
      <h3>${esc(p.name)}</h3>
      <div class="pd-meta">${COMP_CN[p.comp]} · ${esc(p.teamCn || p.team)} ${p.team !== p.teamCn ? `<span style="opacity:.65">${esc(p.team)}</span>` : ""} · ${esc(p.pos || "")}${p.position ? `（${esc(p.position)}）` : ""}</div>
    </div>
    <div class="detail-actions no-print"><button class="btn ghost small" data-print="player">打印 / 导出球探报告</button><span class="small-note">同位置百分位 · 相似球员 · 对比</span></div>
    <div class="metric-grid">
      <div class="metric"><div class="v">${num(p.xG90, 2)}</div><div class="k">xG / 90</div></div>
      <div class="metric"><div class="v">${num(p.xA90, 2)}</div><div class="k">xA / 90</div></div>
      <div class="metric"><div class="v">${num(p.xGxA90, 2)}</div><div class="k">xG + xA / 90</div><div class="ci-note">${ci}</div></div>
      <div class="metric"><div class="v">${signed(p.GmxG, 2)}</div><div class="k">进球 − xG（${p.G} 球 / xG ${num(p.xG, 2)}）</div></div>
    </div>
    <div id="playerPitch">${shots.length ? pitchSVG(shots, { mode: "player", player: p.name }) : `<div class="small-note" style="padding:24px 0">本次赛事没有射门记录。</div>`}</div>
    <div class="pd-stats">
      <div><span>出场 / 分钟</span><b>${p.mp} 场 · ${num(p.min, 0)} 分钟</b></div>
      <div><span>射门</span><b>${p.S} 次</b></div>
      <div><span>每脚射门 xG</span><b>${num(p.xGperS, 3)}</b></div>
      <div><span>关键传球</span><b>${p.KP} 次</b></div>
      <div><span>SCA</span><b>${p.SCA} 次（${num(p.SCA90, 2)}/90）</b></div>
      <div><span>推进传球 / 90</span><b>${num(p.progP90, 2)}</b></div>
      <div><span>压迫 / 90</span><b>${num(p.press90, 2)}</b></div>
      <div><span>xG + xA 总量</span><b>${num(p.xGxA, 2)}</b></div>
    </div>
    <div class="pct-section">
      <div class="pct-title">同赛事同位置百分位（≥270 分钟球员池 · 越高越突出）</div>
      <div class="pct-bars">${pctBars || '<div class="small-note">暂无百分位数据</div>'}</div>
    </div>
    <div class="pct-section">
      <div class="pct-title">同赛事相似球员（风格余弦相似度 · 不是能力排名）</div>
      <div class="similar-chips">${sims || '<span class="small-note">暂无相似球员（需≥270 分钟）</span>'}</div>
    </div>
    <div class="compare-box no-print">
      <div class="pct-title">两球员对比</div>
      <select id="compareSelect" aria-label="选择对比球员"><option value="">选择对比球员…</option>${options}</select>
      ${cmp ? `<table class="compare-table"><thead><tr><th>指标</th><th>${esc(p.name)}</th><th>${esc(cmp.name)}</th></tr></thead><tbody>${cmpRows}</tbody></table>` : '<div class="small-note">选择一名同赛事球员查看并排对比（红色 = 该项更高）。</div>'}
    </div>
    <p class="small-note" style="margin:10px 0 0">xG、xA 为 StatsBomb 口径；点球计入个人 xG。圆越大 = 该次射门 xG 越高，实心 = 进球。</p>`;
}

/* ---------- teams ---------- */
function teamsForComp(comp) {
  return state.teams.filter((t) => t.comp === comp);
}
function defaultTeam(comp) {
  const list = teamsForComp(comp);
  const preferred = comp === "euro2024" ? "Spain" : "Argentina";
  return (list.find((t) => t.team === preferred) || list.sort((a, b) => b.xGDiffPm - a.xGDiffPm)[0]).team;
}
function renderTeamControls() {
  const sel = $("#teamComp");
  sel.innerHTML = Object.entries(COMP_CN).map(([k, v]) => `<option value="${k}">${v}</option>`).join("");
  sel.value = state.teamComp;
}
function renderTeams() {
  const list = teamsForComp(state.teamComp);
  if (!list.find((t) => t.team === state.team)) state.team = defaultTeam(state.teamComp);
  const sorted = [...list].sort((a, b) => b.xGDiffPm - a.xGDiffPm);
  const top5 = new Set(sorted.slice(0, 5).map((t) => t.team));
  const selected = list.find((t) => t.team === state.team);

  // scatter
  const W = 680, H = 450, L = 58, R = 28, T = 24, B = 50;
  const xMax = Math.max(2.4, Math.ceil(Math.max(...list.map((t) => t.xGAPm)) * 2) / 2 + 0.1);
  const yMax = Math.max(3.2, Math.ceil(Math.max(...list.map((t) => t.xGPm)) * 2) / 2);
  const xs = list.map((t) => t.xGAPm).sort((a, b) => a - b);
  const ys = list.map((t) => t.xGPm).sort((a, b) => a - b);
  const med = (a) => (a.length % 2 ? a[(a.length - 1) / 2] : (a[a.length / 2 - 1] + a[a.length / 2]) / 2);
  const mx = med(xs), my = med(ys);
  const x = (v) => L + (v / xMax) * (W - L - R);
  const y = (v) => T + (1 - v / yMax) * (H - T - B);
  let sc = `<svg viewBox="0 0 ${W} ${H}" class="scatter-svg" role="img" aria-label="球队 xG 进攻与防守散点图">`;
  for (let i = 0; i <= 4; i++) {
    const v = (xMax * i) / 4;
    sc += `<line x1="${x(v)}" x2="${x(v)}" y1="${T}" y2="${H - B}" class="grid-line"/>`;
    sc += `<text x="${x(v)}" y="${H - B + 18}" text-anchor="middle" class="axis-text">${num(v, 1)}</text>`;
  }
  for (let i = 0; i <= 4; i++) {
    const v = (yMax * i) / 4;
    sc += `<line x1="${L}" x2="${W - R}" y1="${y(v)}" y2="${y(v)}" class="grid-line"/>`;
    sc += `<text x="${L - 8}" y="${y(v) + 3}" text-anchor="end" class="axis-text">${num(v, 1)}</text>`;
  }
  sc += `<line x1="${x(mx)}" x2="${x(mx)}" y1="${T}" y2="${H - B}" stroke="rgba(19,35,28,.28)" stroke-dasharray="4 5"/>`;
  sc += `<line x1="${L}" x2="${W - R}" y1="${y(my)}" y2="${y(my)}" stroke="rgba(19,35,28,.28)" stroke-dasharray="4 5"/>`;
  sc += `<line x1="${L}" x2="${W - R}" y1="${H - B}" y2="${H - B}" class="axis-line"/>`;
  sc += `<line x1="${L}" x2="${L}" y1="${T}" y2="${H - B}" class="axis-line"/>`;
  sc += `<text x="${(L + W - R) / 2}" y="${H - 8}" text-anchor="middle" class="axis-title">每场 xG 失球（越左防守越好）</text>`;
  sc += `<text x="16" y="${(T + H - B) / 2}" text-anchor="middle" class="axis-title" transform="rotate(-90 16 ${(T + H - B) / 2})">每场 xG 进球（越上进攻越强）</text>`;

  const draw = [...list].sort((a, b) => (a.team === state.team ? 1 : 0) - (b.team === state.team ? 1 : 0));
  const labelOffsets = {
    Portugal: [11, -9],
    Germany: [-12, -8, "end"],
    England: [-12, 11, "end"],
    Spain: [12, 6],
    France: [-12, 9, "end"],
    Croatia: [12, -5],
  };
  for (const t of draw) {
    const cx = x(t.xGAPm), cy = y(t.xGPm);
    const r = 6 + t.matches * 0.72;
    const isSel = t.team === state.team;
    const fill = isSel ? "var(--gold)" : top5.has(t.team) ? "var(--coral)" : "var(--green-3)";
    const tip = `<b>${esc(t.cn)}</b> ${esc(t.team)}<br>${t.matches} 场 · ${t.wins}胜${t.draws}平${t.losses}负<br>xG ${num(t.xGPm, 2)} / xGA ${num(t.xGAPm, 2)} / 差 ${signed(t.xGDiffPm, 2)}<br>点击查看雷达图`;
    sc += `<circle data-team="${esc(t.team)}" data-tip="${tip}" cx="${cx}" cy="${cy}" r="${r}" fill="${fill}" fill-opacity="${isSel ? 0.95 : 0.82}" stroke="${isSel ? "#fff8e7" : "#fffdf8"}" stroke-width="${isSel ? 2.4 : 1.6}" style="cursor:pointer"/>`;
    if (top5.has(t.team) || isSel) {
      const off = labelOffsets[t.team];
      const lx = off ? cx + off[0] : cx + r + 5;
      const ly = off ? cy + off[1] : cy + 4;
      const anchor = off && off[2] ? off[2] : "start";
      sc += `<text data-team="${esc(t.team)}" data-tip="${tip}" x="${lx}" y="${ly}" text-anchor="${anchor}" font-size="11" font-weight="${isSel ? 700 : 600}" fill="${isSel ? "#8a6416" : "var(--ink)"}" style="cursor:pointer">${esc(t.cn)}</text>`;
    }
  }
  sc += `</svg>`;
  $("#teamScatter").innerHTML = sc;

  // rank list
  const rows = sorted.slice(0, 8).map((t, i) => {
    const width = Math.max(4, Math.min(100, ((t.xGDiffPm + 0.6) / 2.0) * 100));
    return `<tr class="clickable ${t.team === state.team ? "hl-row" : ""}" data-team="${esc(t.team)}">
      <td>${i + 1}</td>
      <td><b>${esc(t.cn)}</b> <span class="small-note">${esc(t.team)}</span></td>
      <td class="num">${t.matches}</td>
      <td class="num">${num(t.xGPm, 2)}</td>
      <td class="num">${num(t.xGAPm, 2)}</td>
      <td class="num"><b>${signed(t.xGDiffPm, 2)}</b></td>
      <td class="bar-cell" style="width:26%"><div class="bar-track"><div class="bar-fill" style="width:${width}%"></div></div></td>
    </tr>`;
  }).join("");
  $("#teamRank").innerHTML = `<table class="mini-table"><thead><tr><th>#</th><th>球队</th><th class="num">场</th><th class="num">xG/场</th><th class="num">xGA/场</th><th class="num">xG差</th><th></th></tr></thead><tbody>${rows}</tbody></table>`;

  // detail + radar
  const metrics = [
    { label: "xG 进攻", pct: selected.xg_for_pmPct, value: num(selected.xGPm, 2) },
    { label: "xG 防守", pct: selected.xg_against_pmPct, value: num(selected.xGAPm, 2), note: "失球越少越好" },
    { label: "xG 差", pct: selected.xg_diff_pmPct, value: signed(selected.xGDiffPm, 2) },
    { label: "机会质量", pct: selected.shot_qualityPct, value: num(selected.shotQ, 3) },
    { label: "传球份额", pct: selected.pass_sharePct, value: `${num(selected.passShare * 100, 1)}%` },
    { label: "压迫强度", pct: selected.ppdaPct, value: num(selected.ppda, 1), note: "PPDA 越低越强" },
    { label: "高位夺回", pct: selected.high_turnovers_pmPct, value: `${num(selected.highTO, 1)}/场` },
    { label: "推进传球", pct: selected.progressive_passes_pmPct, value: `${num(selected.progPm, 1)}/场` },
  ];
  $("#teamDetail").innerHTML = `
    <div class="td-head">
      <div><h3>${esc(selected.cn)}</h3><div class="en">${esc(selected.team)} · ${COMP_CN[selected.comp]}</div></div>
      <div class="td-record"><b>${selected.wins}–${selected.draws}–${selected.losses}</b>胜–平–负</div>
    </div>
    <div class="chips">
      <span class="chip">进球 <b>${selected.GF}</b></span>
      <span class="chip">失球 <b>${selected.GA}</b></span>
      <span class="chip">xG <b>${num(selected.xGF, 1)}</b></span>
      <span class="chip">xGA <b>${num(selected.xGA, 1)}</b></span>
      <span class="chip">进球−xG <b>${signed(selected.gmxg, 1)}</b></span>
      <span class="chip">传球成功率 <b>${num(selected.passPct, 1)}%</b></span>
    </div>
    <p class="ci-note" style="margin:0 0 10px">xG 差/场 ${signed(selected["xGDiffPm"], 2)} · 按比赛 bootstrap 95% CI [${num(selected.ciLow, 2)}, ${num(selected.ciHigh, 2)}]（${selected.matches} 场；区间较宽，反映样本量有限）</p>
    <div class="radar-wrap">
      <div>${radarSVG(metrics)}</div>
      <div class="pct-list">
        ${metrics.map((m) => `<div class="pct-row"><div class="top"><span>${m.label}${m.note ? `<span style="opacity:.6"> · ${m.note}</span>` : ""}</span><b>${m.value}</b></div><div class="pct-track"><div class="pct-fill" style="width:${Math.max(2, selected[m.pct] ?? 0)}%"></div></div></div>`).join("")}
      </div>
    </div>
    <p class="small-note" style="margin:12px 0 0">雷达与外圈数字为赛事内百分位（0–100，越高代表该项越强/越极端）。PPDA 只含抢断、拦截、犯规，不含压迫事件；xG 失球已做反向处理。胜–平–负按 90/120 分钟比分统计，点球大战按平局计。</p>`;
}
function radarSVG(metrics) {
  const size = 300, cx = 150, cy = 148, R = 78;
  const n = metrics.length;
  const angle = (i) => -Math.PI / 2 + (i * 2 * Math.PI) / n;
  const pt = (i, r) => [cx + Math.cos(angle(i)) * r, cy + Math.sin(angle(i)) * r];
  let s = `<svg viewBox="0 0 ${size} ${size}" class="radar-svg" role="img" aria-label="球队百分位雷达图">`;
  for (let level = 1; level <= 4; level++) {
    const pts = metrics.map((_, i) => pt(i, (R * level) / 4).map((v) => v.toFixed(1)).join(",")).join(" ");
    s += `<polygon points="${pts}" fill="${level === 4 ? "rgba(13,70,50,.04)" : "none"}" stroke="rgba(19,35,28,.13)" stroke-width="1"/>`;
  }
  metrics.forEach((_, i) => {
    const [x2, y2] = pt(i, R);
    s += `<line x1="${cx}" y1="${cy}" x2="${x2}" y2="${y2}" stroke="rgba(19,35,28,.11)" stroke-width="1"/>`;
  });
  const poly = metrics.map((m, i) => pt(i, (R * Math.max(0, Math.min(100, m.pct ?? 0))) / 100).map((v) => v.toFixed(1)).join(",")).join(" ");
  s += `<polygon points="${poly}" fill="rgba(226,95,45,.22)" stroke="var(--coral)" stroke-width="2"/>`;
  metrics.forEach((m, i) => {
    const [x2, y2] = pt(i, (R * Math.max(0, Math.min(100, m.pct ?? 0))) / 100);
    s += `<circle cx="${x2}" cy="${y2}" r="3" fill="var(--coral)" stroke="#fffdf8" stroke-width="1.4"/>`;
    const [lx, ly] = pt(i, R + 15);
    const anchor = Math.abs(lx - cx) < 12 ? "middle" : lx > cx ? "start" : "end";
    s += `<text x="${lx}" y="${ly + 3}" text-anchor="${anchor}" font-size="10.5" fill="var(--ink-2)" font-weight="600">${m.label}</text>`;
  });
  s += `</svg>`;
  return s;
}

/* ---------- model ---------- */
function modelTable(model) {
  const cv = model.cv;
  const rows = [
    ["逻辑回归 · 距离+角度", cv.logistic.base],
    ["逻辑回归 + 射门情境", cv.logistic.context],
    ["逻辑回归 + 情境 + 360", cv.logistic.full_360, true],
    ["GBDT + 360（对照）", cv.hgb.full_360],
    ["StatsBomb xG（参考）", cv.statsbomb_xg],
  ];
  return `<table class="table"><thead><tr><th>模型（5 折 OOF）</th><th>Log loss</th><th>Brier</th><th>AUC</th><th>ECE</th></tr></thead><tbody>
    ${rows.map(([name, m, hl]) => `<tr class="${hl ? "hl-row" : ""}"><td>${name}</td><td>${num(m.log_loss, 4)}</td><td>${num(m.brier, 4)}</td><td>${num(m.auc, 3)}</td><td>${num(m.ece, 4)}</td></tr>`).join("")}
  </tbody></table>`;
}
function loglossBarsSVG(model) {
  const items = [
    ["距离+角度", model.cv.logistic.base.log_loss, "#8a958e"],
    ["+ 射门情境", model.cv.logistic.context.log_loss, "#2b8ea3"],
    ["+ 360° 站位", model.cv.logistic.full_360.log_loss, "#e25f2d"],
    ["StatsBomb xG", model.cv.statsbomb_xg.log_loss, "#bf9030"],
  ];
  const W = 640, rowH = 42, T = 22, L = 108, R = 70;
  const H = T + items.length * rowH + 20;
  const x0 = 0.24, x1 = 0.29;
  const x = (v) => L + ((v - x0) / (x1 - x0)) * (W - L - R);
  let s = `<svg viewBox="0 0 ${W} ${H}" class="lollipop-svg" role="img" aria-label="Log loss 对比">`;
  for (let i = 0; i <= 5; i++) {
    const v = x0 + ((x1 - x0) * i) / 5;
    s += `<line x1="${x(v)}" x2="${x(v)}" y1="${T - 6}" y2="${H - 18}" class="grid-line"/><text x="${x(v)}" y="${H - 4}" text-anchor="middle" class="axis-text">${num(v, 2)}</text>`;
  }
  items.forEach(([name, v, color], i) => {
    const yy = T + i * rowH + 12;
    s += `<text x="${L - 10}" y="${yy + 4}" text-anchor="end" font-size="11.5" fill="var(--ink)" font-weight="${name.includes("360") ? 700 : 500}">${name}</text>`;
    s += `<rect x="${x(x0)}" y="${yy - 8}" width="${Math.max(2, x(v) - x(x0))}" height="16" rx="8" fill="${color}" opacity="${i === 2 ? 0.95 : 0.72}"/>`;
    s += `<text x="${x(v) + 7}" y="${yy + 4}" font-size="11.5" font-weight="700" fill="${color}">${num(v, 4)}</text>`;
  });
  s += `</svg>`;
  return s;
}
function deltaSVG(delta) {
  const W = 560, H = 120, L = 26, R = 26, y = 62;
  const lo = -0.02, hi = 0.004;
  const x = (v) => L + ((v - lo) / (hi - lo)) * (W - L - R);
  let s = `<svg viewBox="0 0 ${W} ${H}" class="delta-svg" role="img" aria-label="360 增量置信区间">`;
  s += `<line x1="${x(lo)}" x2="${x(hi)}" y1="${y}" y2="${y}" stroke="rgba(19,35,28,.25)"/>`;
  for (let i = 0; i <= 6; i++) {
    const v = lo + ((hi - lo) * i) / 6;
    s += `<line x1="${x(v)}" x2="${x(v)}" y1="${y - 5}" y2="${y + 5}" stroke="rgba(19,35,28,.25)"/><text x="${x(v)}" y="${y + 24}" text-anchor="middle" font-size="10" fill="var(--muted)">${num(v, 3)}</text>`;
  }
  s += `<line x1="${x(0)}" x2="${x(0)}" y1="${y - 26}" y2="${y + 26}" stroke="#b08a3c" stroke-dasharray="3 4"/>`;
  s += `<line x1="${x(delta.ci_low)}" x2="${x(delta.ci_high)}" y1="${y}" y2="${y}" stroke="#f0a079" stroke-width="4" stroke-linecap="round"/>`;
  s += `<circle cx="${x(delta.delta)}" cy="${y}" r="7" fill="#e25f2d" stroke="#fff4ec" stroke-width="2"/>`;
  s += `<text x="${x(delta.delta)}" y="${y - 16}" text-anchor="middle" font-size="12" font-weight="700" fill="var(--coral)">Δ ${num(delta.delta, 4)}</text>`;
  s += `<text x="${x(0)}" y="${y - 34}" text-anchor="middle" font-size="10" fill="var(--muted)">0（无差异）</text>`;
  s += `<text x="${W / 2}" y="16" text-anchor="middle" font-size="10.5" fill="var(--muted)">按比赛配对 bootstrap 95% CI · 负值 = 360° 模型更好</text>`;
  s += `</svg>`;
  return s;
}
function calibrationSVG(model) {
  const cal = model.calibration;
  const groups = {};
  cal.forEach((r) => { (groups[r.model] = groups[r.model] || []).push(r); });
  const colors = { "Logistic · 360": "#e25f2d", "GBDT · 360": "#2b8ea3", "StatsBomb xG": "#bf9030" };
  const W = 560, H = 390, L = 52, R = 20, T = 18, B = 48;
  const maxV = 0.7;
  const x = (v) => L + (v / maxV) * (W - L - R);
  const y = (v) => T + (1 - v / maxV) * (H - T - B);
  let s = `<svg viewBox="0 0 ${W} ${H}" class="calib-svg" role="img" aria-label="校准曲线">`;
  for (let i = 0; i <= 5; i++) {
    const v = (maxV * i) / 5;
    s += `<line x1="${x(v)}" x2="${x(v)}" y1="${T}" y2="${H - B}" class="grid-line"/><text x="${x(v)}" y="${H - B + 18}" text-anchor="middle" class="axis-text">${num(v, 1)}</text>`;
    s += `<line x1="${L}" x2="${W - R}" y1="${y(v)}" y2="${y(v)}" class="grid-line"/><text x="${L - 8}" y="${y(v) + 3}" text-anchor="end" class="axis-text">${num(v, 1)}</text>`;
  }
  s += `<line x1="${L}" x2="${W - R}" y1="${H - B}" y2="${H - B}" class="axis-line"/><line x1="${L}" x2="${L}" y1="${T}" y2="${H - B}" class="axis-line"/>`;
  s += `<line x1="${x(0)}" y1="${y(0)}" x2="${x(maxV)}" y2="${y(maxV)}" stroke="rgba(19,35,28,.35)" stroke-dasharray="5 5"/>`;
  s += `<text x="${(L + W - R) / 2}" y="${H - 8}" text-anchor="middle" class="axis-title">预测进球概率</text>`;
  s += `<text x="16" y="${(T + H - B) / 2}" text-anchor="middle" class="axis-title" transform="rotate(-90 16 ${(T + H - B) / 2})">实际进球率</text>`;
  for (const [name, rows] of Object.entries(groups)) {
    const sorted = [...rows].sort((a, b) => a.pred - b.pred);
    const color = colors[name] || "#13231c";
    const d = sorted.map((r, i) => `${i ? "L" : "M"} ${x(r.pred).toFixed(1)} ${y(r.obs).toFixed(1)}`).join(" ");
    s += `<path d="${d}" fill="none" stroke="${color}" stroke-width="2.2" stroke-linejoin="round"/>`;
    sorted.forEach((r) => { s += `<circle cx="${x(r.pred)}" cy="${y(r.obs)}" r="3.6" fill="${color}" stroke="#fffdf8" stroke-width="1.2" data-tip="${esc(name)}<br>预测 ${num(r.pred, 3)} · 实际 ${num(r.obs, 3)} · n=${r.n}"/>`; });
  }
  s += `</svg>`;
  return s;
}
function effectsSVG(model) {
  const rows = (model.effects_full || []).filter((r) => ["per_1sd", "flag_vs_not"].includes(r.kind)).sort((a, b) => Math.abs(b.coef) - Math.abs(a.coef)).slice(0, 8);
  const W = 640, rowH = 38, T = 22, L = 236, R = 70;
  const H = T + rows.length * rowH + 16;
  const lo = 0.55, hi = 1.8;
  const x = (v) => L + ((v - lo) / (hi - lo)) * (W - L - R);
  let s = `<svg viewBox="0 0 ${W} ${H}" class="effects-svg" role="img" aria-label="赔率比">`;
  for (let i = 0; i <= 5; i++) {
    const v = lo + ((hi - lo) * i) / 5;
    s += `<line x1="${x(v)}" x2="${x(v)}" y1="${T - 8}" y2="${H - 18}" class="grid-line"/><text x="${x(v)}" y="${H - 4}" text-anchor="middle" class="axis-text">${num(v, 2)}</text>`;
  }
  s += `<line x1="${x(1)}" x2="${x(1)}" y1="${T - 8}" y2="${H - 18}" stroke="rgba(19,35,28,.38)" stroke-dasharray="4 4"/>`;
  rows.forEach((r, i) => {
    const yy = T + i * rowH + 12;
    const color = r.or > 1 ? "#e25f2d" : "#2b8ea3";
    const xr = x(Math.max(lo, Math.min(hi, r.or)));
    s += `<text x="${L - 10}" y="${yy + 4}" text-anchor="end" font-size="11" fill="var(--ink)">${esc(r.label)}</text>`;
    s += `<line x1="${x(1)}" x2="${xr}" y1="${yy}" y2="${yy}" stroke="${color}" stroke-width="2.5" stroke-linecap="round" opacity="0.65"/>`;
    s += `<circle cx="${xr}" cy="${yy}" r="5" fill="${color}" stroke="#fffdf8" stroke-width="1.5" data-tip="${esc(r.label)}<br>OR ${num(r.or, 2)}（${r.or > 1 ? "提高" : "降低"}进球概率）"/>`;
    if (r.or > 1) s += `<text x="${xr + 10}" y="${yy + 4}" font-size="11" font-weight="700" fill="${color}">×${num(r.or, 2)}</text>`;
    else s += `<text x="${xr - 9}" y="${yy + 4}" text-anchor="end" font-size="11" font-weight="700" fill="${color}">×${num(r.or, 2)}</text>`;
  });
  s += `</svg>`;
  return s;
}
function renderModel() {
  const m = state.model;
  const d = m.deltas.full_360_vs_context.log_loss;
  const ctx = m.cv.logistic.context;
  const full = m.cv.logistic.full_360;
  const sb = m.cv.statsbomb_xg;
  const ext = m.external_tournament;
  const ab = [...m.ablation].sort((a, b) => a.log_loss - b.log_loss);
  const abName = {
    geometry: "距离 + 角度",
    "geometry+flags": "+ 射门标志",
    "geometry+body_part": "+ 部位/技术/来源",
    "geometry+context": "+ 全部射门情境",
    "context+cone": "+ 锥内 / 5码防守者",
    "context+nearest": "+ 最近防守者距离",
    "context+keeper": "+ 门将位置",
    full_360: "+ 全部 360°",
  };
  $("#modelContent").innerHTML = `
    <div class="model-hero">
      <div class="card">
        <div class="card-title"><h3>三档 xG 模型，逐个加信息</h3><span class="sub">5 折按比赛分组交叉验证</span></div>
        <p class="small-note" style="margin-top:0">建模样本：${int(m.sample.shots_model)} 次非点球射门（欧洲杯 ${int(m.sample.by_competition.euro2024.shots)}、世界杯 ${int(m.sample.by_competition.wc2022.shots)}），${m.sample.goals} 粒进球，进球率 ${num(m.sample.goal_rate * 100, 2)}%。${m.sample.penalties_excluded} 次点球被排除。</p>
        ${modelTable(m)}
        <div style="margin-top:12px">${loglossBarsSVG(m)}</div>
        <p class="small-note" style="margin-bottom:0">横轴为 log loss，从 0.24 起以放大差异。GBDT 在本样本上过拟合、表现更差，因此主模型采用逻辑回归。</p>
      </div>
      <div class="card">
        <div class="delta-callout">
          <div class="big">−${num(Math.abs(d.delta), 4)}</div>
          <div class="txt"><b>360° 防守站位的增量（log loss）</b><br>相对“距离 + 角度 + 射门情境”，按比赛配对 bootstrap 95% CI [${num(d.ci_low, 4)}, ${num(d.ci_high, 4)}]。<br>AUC ${num(ctx.auc, 3)} → <b>${num(full.auc, 3)}</b>；Brier ${num(ctx.brier, 4)} → ${num(full.brier, 4)}。</div>
        </div>
        <div style="margin:10px 0 4px">${deltaSVG(d)}</div>
        <div class="m-metric-row">
          <div class="m-pill"><div class="v">${num(sb.log_loss, 4)}</div><div class="k">StatsBomb xG log loss（参考）</div></div>
          <div class="m-pill"><div class="v">${num(full.log_loss, 4)}</div><div class="k">自建最佳 log loss</div></div>
          <div class="m-pill"><div class="v">${num(sb.auc, 3)}</div><div class="k">StatsBomb xG AUC</div></div>
        </div>
        <p class="small-note" style="margin:10px 0 0">StatsBomb xG 是专有模型、且在同一批射门上直接评估，只作行业标尺；本项目的目标是做透明的解释与可复现的增量检验，而不是宣称超过它。自建模型与它的 log loss 差距为 ${num(full.log_loss - sb.log_loss, 4)}。</p>
      </div>
    </div>
    <div class="model-grid">
      <div class="card">
        <div class="card-title"><h3>校准曲线</h3><span class="sub">10 个分位箱 · 虚线为完美校准</span></div>
        ${calibrationSVG(m)}
        <div class="legend">
          <span><i style="background:var(--coral)"></i>Logistic · 360</span>
          <span><i style="background:var(--teal)"></i>GBDT · 360</span>
          <span><i style="background:var(--gold)"></i>StatsBomb xG</span>
        </div>
        <p class="small-note" style="margin:8px 0 0">我们的逻辑回归校准尚可（ECE ${num(full.ece, 4)}），但在高概率区间略有偏差；StatsBomb xG 的 ECE 为 ${num(sb.ece, 4)}。</p>
      </div>
      <div class="card">
        <div class="card-title"><h3>360° 消融：信号来自哪里</h3><span class="sub">逻辑回归 · 5 折 OOF</span></div>
        <table class="table">
          <thead><tr><th>规格</th><th>Log loss</th><th>Brier</th><th>AUC</th></tr></thead>
          <tbody>${ab.map((r) => `<tr class="${r.spec === "full_360" ? "hl-row" : ""}"><td>${abName[r.spec] || r.spec}</td><td>${num(r.log_loss, 4)}</td><td>${num(r.brier, 4)}</td><td>${num(r.auc, 3)}</td></tr>`).join("")}</tbody>
        </table>
        <p class="small-note" style="margin:10px 0 0">单组 360 特征中，门将位置带来的增益最大；合在一起比任何单一组更好，说明“谁在挡、门将站哪”是互补信息。</p>
      </div>
    </div>
    <div class="model-grid">
      <div class="card">
        <div class="card-title"><h3>哪些因素在改变进球概率？</h3><span class="sub">逻辑回归赔率比（OR）· 仅展示 360 与射门标志</span></div>
        ${effectsSVG(m)}
        <p class="small-note" style="margin:8px 0 0">连续变量为标准化后的 +1 个标准差；OR &gt; 1 表示提高进球赔率，OR &lt; 1 表示降低。它们是条件相关，不是因果效应。</p>
      </div>
      <div class="card">
        <div class="card-title"><h3>跨赛事外部验证</h3><span class="sub">在一个赛事训练，到另一个赛事测试（log loss）</span></div>
        <table class="table">
          <thead><tr><th>训练 → 测试</th><th>基线</th><th>+情境</th><th>+360°</th><th>StatsBomb</th></tr></thead>
          <tbody>
            <tr><td>欧洲杯 → 世界杯</td><td>${num(ext.train_euro2024_test_wc2022.base.log_loss, 4)}</td><td>${num(ext.train_euro2024_test_wc2022.context.log_loss, 4)}</td><td>${num(ext.train_euro2024_test_wc2022.full_360.log_loss, 4)}</td><td>${num(ext.train_euro2024_test_wc2022.statsbomb_xg.log_loss, 4)}</td></tr>
            <tr><td>世界杯 → 欧洲杯</td><td>${num(ext.train_wc2022_test_euro2024.base.log_loss, 4)}</td><td>${num(ext.train_wc2022_test_euro2024.context.log_loss, 4)}</td><td>${num(ext.train_wc2022_test_euro2024.full_360.log_loss, 4)}</td><td>${num(ext.train_wc2022_test_euro2024.statsbomb_xg.log_loss, 4)}</td></tr>
          </tbody>
        </table>
        <p class="small-note" style="margin:10px 0 0">两个方向都呈现“基线 &gt; +情境 &gt; +360°”的排序；跨赛事后与 StatsBomb xG 的差距会扩大——外部验证暴露的是泛化成本。</p>
      </div>
    </div>
    <div class="card">
      <div class="card-title"><h3>方法与解释边界</h3><span class="sub">读数字前先读这里</span></div>
      <ul class="method-list">
        <li><b>数据：</b>StatsBomb Open Data（欧洲杯 2024：55/282；世界杯 2022：43/106），共 ${int(m.sample.matches)} 场、${int(m.sample.shots_model)} 次建模射门；360° 定格帧嵌在射门事件中，非点球射门覆盖率 100%。</li>
        <li><b>特征：</b>距离取对数、角度；部位、技术动作、射门类型、进攻来源；一脚触球、受压迫、折射、单刀；射门锥内防守者数、最近防守者距离、5 码内防守者数、门将离门中心距离、门将离门线距离。</li>
        <li><b>验证：</b>StratifiedGroupKFold（按 match_id 分组，防止同场泄漏）；跨赛事外部验证；按比赛配对 bootstrap 2,000 次给 log loss / Brier 差值置信区间。</li>
        <li><b>不是因果：</b>360 变量与射门结果在同时点测量。门将离门线更远对应更高进球概率，可能是因为他面对的是已经被打穿的单刀，而不是“出击导致丢球”。</li>
        <li><b>参考基准：</b>StatsBomb xG 为专有模型，在同一批射门上直接评估（未做交叉验证），不能与我们的 OOF 结果视为同条件比较；它只是行业标尺。</li>
        <li><b>范围：</b>两届国家队大赛、每项赛事内的百分位；分钟按事件时间戳（含补时）计算；PPDA 分母不含压迫事件。结论不应直接外推到俱乐部或联赛。</li>
      </ul>
    </div>`;
}

/* ---------- overview ---------- */
function renderOverview() {
  const s = state.meta.stats;
  const m = state.meta.model;
  $("#overviewGrid").innerHTML = `
    <div class="card step"><div class="idx">01</div><h3>数据：从事件流开始</h3><p>${s.matches} 场比赛（欧洲杯 51 + 世界杯 64）、${int(s.events)} 条 StatsBomb 事件，清洗出 ${int(s.shots)} 次射门、${int(s.players)} 名有出场时间的球员。非点球射门全部带 360° 定格帧。</p></div>
    <div class="card step"><div class="idx">02</div><h3>模型：给 xG 加一层 360°</h3><p>距离+角度（log loss ${num(m.logLossBase, 4)}）→ 加入射门情境（${num(m.logLossContext, 4)}）→ 再加入 360° 防守站位（<b>${num(m.logLoss, 4)}</b>）。AUC ${num(m.auc, 3)}，按比赛分组 5 折交叉验证。</p></div>
    <div class="card step"><div class="idx">03</div><h3>产品：把数字变成复盘</h3><p>比赛页有射门图与累计 xG；球员页能按多个指标筛选与查看个人射门图；球队页把进攻、防守与压迫风格放在同一张图里；模型页公开所有验证与局限。</p></div>`;

  const creators = [...state.players].filter((p) => (p.min || 0) >= 270).sort((a, b) => b.xGxA90 - a.xGxA90).slice(0, 6);
  const euroTeams = [...state.teams].filter((t) => t.comp === "euro2024").sort((a, b) => b.xGDiffPm - a.xGDiffPm).slice(0, 6);
  const maxDiff = Math.max(...euroTeams.map((t) => t.xGDiffPm));
  $("#overviewLists").innerHTML = `
    <div class="card">
      <div class="card-title"><h3>机会创造 Top 6</h3><span class="sub">≥270 分钟 · xG+xA/90</span></div>
      <table class="mini-table">
        <thead><tr><th>#</th><th>球员</th><th>球队</th><th class="num">xG</th><th class="num">xA</th><th class="num">xG+xA/90</th></tr></thead>
        <tbody>${creators.map((p, i) => `<tr class="clickable" data-player="${esc(p.id)}"><td>${i + 1}</td><td><b>${esc(p.name)}</b></td><td>${esc(p.teamCn || p.team)} <span class="small-note">${COMP_CN[p.comp].replace(" 2024", "").replace(" 2022", "")}</span></td><td class="num">${num(p.xG, 2)}</td><td class="num">${num(p.xA, 2)}</td><td class="num"><b>${num(p.xGxA90, 2)}</b></td></tr>`).join("")}</tbody>
      </table>
      <p class="small-note" style="margin:8px 0 0">点击任意球员进入球探页；xG、xA 均为 StatsBomb 口径，点球计入。</p>
    </div>
    <div class="card">
      <div class="card-title"><h3>欧洲杯 xG 差 Top 6</h3><span class="sub">每场 xG 进球 − 每场 xG 失球</span></div>
      <table class="mini-table">
        <thead><tr><th>#</th><th>球队</th><th class="num">场</th><th class="num">xG/场</th><th class="num">xGA/场</th><th class="num">xG 差</th><th></th></tr></thead>
        <tbody>${euroTeams.map((t, i) => `<tr class="clickable" data-team="${esc(t.team)}"><td>${i + 1}</td><td><b>${esc(t.cn)}</b></td><td class="num">${t.matches}</td><td class="num">${num(t.xGPm, 2)}</td><td class="num">${num(t.xGAPm, 2)}</td><td class="num"><b>${signed(t.xGDiffPm, 2)}</b></td><td style="width:24%"><div class="bar-track"><div class="bar-fill" style="width:${Math.max(8, (t.xGDiffPm / maxDiff) * 100)}%"></div></div></td></tr>`).join("")}</tbody>
      </table>
      <p class="small-note" style="margin:8px 0 0">点击球队进入球队风格页。xG 差第一不等于冠军——西班牙最终夺冠，但并非 xG 差榜首。</p>
    </div>`;
  $$("#overviewLists [data-player]").forEach((el) =>
    el.addEventListener("click", () => {
      const p = state.players.find((x) => x.id === el.dataset.player);
      if (!p) return;
      state.playerComp = p.comp;
      state.playerTeam = "ALL";
      state.playerQuery = "";
      state.playerSort = "xGxA90";
      state.minMinutes = true;
      state.playerId = p.id;
      renderPlayerControls();
      renderPlayerList();
      switchTab("players");
    })
  );
  $$("#overviewLists [data-team]").forEach((el) =>
    el.addEventListener("click", () => {
      state.teamComp = "euro2024";
      state.team = el.dataset.team;
      renderTeamControls();
      renderTeams();
      switchTab("teams");
    })
  );
}

/* ---------- top-level render ---------- */
function renderHero() {
  const s = state.meta.stats;
  const m = state.meta.model;
  $("#heroFoot").innerHTML = `<span><b>${int(s.modelShots)}</b> 次非点球射门</span><span><b>100%</b> 带 360 定格帧</span><span><b>${int(s.events)}</b> 条事件</span><span>AUC <b>${num(m.auc, 3)}</b></span>`;
  const stats = [
    [int(s.matches), "场比赛", "欧洲杯 51 + 世界杯 64"],
    [int(s.shots), "次射门", `其中 ${int(s.modelShots)} 次进入 xG 建模`],
    [int(s.events), "条事件", "射门、传球、压迫、换人…"],
    [int(s.players), "名球员", "有出场时间 · 56 队次（24+32）"],
    [`−${num(Math.abs(m.delta360.delta), 4)}`, "log loss", "360° 防守站位的增量"],
  ];
  $("#statStrip").innerHTML = stats.map(([v, k, c]) => `<div class="stat"><div class="num">${v}</div><div class="cap">${k} · ${c}</div></div>`).join("");
  $("#highlights").innerHTML = state.meta.insights.map((h) => `<article class="hl"><div class="kicker">${esc(h.kicker)}</div><div class="big">${esc(h.stat)}<small>${esc(h.unit)}</small></div><h3>${esc(h.title)}</h3><p>${esc(h.body)}</p></article>`).join("");
}

/* ---------- data quality & SQL ---------- */
function renderData() {
  const d = state.dq;
  if (!d) return;
  const okCount = d.checks.filter((c) => c.ok).length;
  const checks = d.checks.map((c) => `<tr><td>${esc(c.item)}</td><td>${esc(c.value)}</td><td>${esc(c.expect)}</td><td class="${c.ok ? "ok" : "bad"}">${c.ok ? "PASS" : "FAIL"}</td></tr>`).join("");
  const defs = d.metrics.map((m) => `<div class="metric-def"><b>${esc(m.name)}</b><span>${esc(m.definition)}</span></div>`).join("");
  const tags = ((d.sql && d.sql.names) || []).map((n) => `<span class="sql-tag">${esc(n)}</span>`).join("");
  $("#dataContent").innerHTML = `
    <div class="dq-grid">
      <div class="dq-card">
        <h3>数据质量对账</h3>
        <div class="dq-summary"><div class="dq-pill"><b>${okCount} / ${d.checks.length}</b><span>检查通过</span></div><div class="dq-pill"><b>115 场</b><span>比赛</span></div><div class="dq-pill"><b>2,769</b><span>射门</span></div><div class="dq-pill"><b>100%</b><span>非点球 360 帧覆盖</span></div></div>
        <div class="table-wrap" style="max-height:none"><table class="dq-table"><thead><tr><th>检查项</th><th>当前值</th><th>期望 / 备注</th><th>结果</th></tr></thead><tbody>${checks}</tbody></table></div>
        <p class="small-note" style="margin-top:8px">对账明细：<code>reports/data_quality.md</code>；所有检查在单元测试与 CI 中复跑。</p>
      </div>
      <div class="dq-card">
        <h3>指标口径</h3>
        ${defs}
        <div class="pct-section">
          <div class="pct-title">DuckDB SQL 校验 · ${(d.sql && d.sql.queryCount) || 0} 条业务查询</div>
          <div class="sql-tags">${tags}</div>
          <p class="small-note" style="margin-top:8px">分层：<code>sql/01_staging.sql → 02_marts.sql → 03_queries.sql</code>，覆盖球员榜、xG 超额/低迷、球队 xG 差、结果与 xG 背离、部位/进攻来源、360 防守者与转化率等。</p>
        </div>
      </div>
    </div>`;
}

/* ---------- print / export ---------- */
function printHTML(inner, title) {
  const holder = document.createElement("div");
  const today = new Date().toISOString().slice(0, 10);
  holder.innerHTML = `<div class="print-head"><div class="print-brand">GoalScope · 球门视角</div><div class="print-sub">${esc(title)} · 数据：StatsBomb Open Data · ${today}</div></div>${inner}<div class="print-foot">GoalScope 自动生成 · 供复盘与球探讨论参考；完整方法、口径与置信区间见在线看板 https://qq3505671095-coder.github.io/goalscope/</div>`;
  holder.querySelectorAll(".no-print, .compare-box").forEach((el) => el.remove());
  document.getElementById("printArea").innerHTML = holder.innerHTML;
  document.body.classList.add("printing");
  window.print();
  setTimeout(() => document.body.classList.remove("printing"), 800);
}
function printCurrent(kind) {
  if (kind === "match") {
    const brief = document.getElementById("matchBrief").innerHTML;
    const score = document.getElementById("matchScore").innerHTML;
    printHTML(`<div class="card">${brief}</div><div class="card">${score}</div>`, "比赛简报");
  } else if (kind === "player") {
    const detail = document.getElementById("playerDetail").innerHTML;
    printHTML(detail, "球员球探报告");
  }
}

function attachEvents() {
  $$("[data-tab]").forEach((btn) => btn.addEventListener("click", () => switchTab(btn.dataset.tab)));
  $$("[data-goto]").forEach((btn) => btn.addEventListener("click", () => switchTab(btn.dataset.goto)));
  $("#matchComp").addEventListener("change", (ev) => { state.matchComp = ev.target.value; fillMatchSelect(); renderMatch(); });
  $("#matchSelect").addEventListener("change", (ev) => { state.matchId = Number(ev.target.value); renderMatch(); });
  $("#playerComp").addEventListener("change", (ev) => { state.playerComp = ev.target.value; state.playerTeam = "ALL"; state.playerId = null; playerTeamOptions(); renderPlayerList(); });
  $("#playerTeam").addEventListener("change", (ev) => { state.playerTeam = ev.target.value; renderPlayerList(); });
  $("#playerSort").addEventListener("change", (ev) => { state.playerSort = ev.target.value; renderPlayerList(); });
  $("#minMinToggle").addEventListener("change", (ev) => { state.minMinutes = ev.target.checked; renderPlayerList(); });
  $("#playerSearch").addEventListener("input", (ev) => { state.playerQuery = ev.target.value; renderPlayerList(); });
  $("#playerTable").addEventListener("click", (ev) => {
    const tr = ev.target.closest("tr[data-id]");
    if (tr) { state.playerId = tr.dataset.id; renderPlayerList(); return; }
    const th = ev.target.closest("th[data-sort]");
    if (th) { state.playerSort = th.dataset.sort; $("#playerSort").value = th.dataset.sort; renderPlayerList(); }
  });
  $("#teamComp").addEventListener("change", (ev) => { state.teamComp = ev.target.value; state.team = defaultTeam(state.teamComp); renderTeams(); });
  $("#teamScatter").addEventListener("click", (ev) => {
    const el = ev.target.closest("[data-team]");
    if (el) { state.team = el.getAttribute("data-team"); renderTeams(); }
  });
  $("#teamRank").addEventListener("click", (ev) => {
    const el = ev.target.closest("[data-team]");
    if (el) { state.team = el.getAttribute("data-team"); renderTeams(); }
  });
  $("#playerDetail").addEventListener("click", (ev) => {
    const chip = ev.target.closest("[data-similar]");
    if (chip) { state.playerId = chip.dataset.similar; state.compareId = null; renderPlayerList(); }
  });
  $("#playerDetail").addEventListener("change", (ev) => {
    if (ev.target.id === "compareSelect") { state.compareId = ev.target.value || null; renderPlayerDetail(); }
  });
  document.addEventListener("click", (ev) => {
    const btn = ev.target.closest("[data-print]");
    if (btn) { ev.preventDefault(); printCurrent(btn.dataset.print); }
  });
}

async function loadData() {
  const files = ["meta", "matches", "match_shots", "players", "player_shots", "teams", "model", "briefs", "dq"];
  const results = await Promise.all(files.map((f) => fetch(`data/${f}.json`).then((r) => { if (!r.ok) throw new Error(`${f}.json: ${r.status}`); return r.json(); })));
  const [meta, matches, matchShots, players, playerShots, teams, model, briefs, dq] = results;
  Object.assign(state, { meta, matches, matchShots, players, playerShots, teams, model, briefs, dq });
}

async function init() {
  try {
    await loadData();
  } catch (err) {
    $("#workspace").innerHTML = `<div class="card"><h3>数据加载失败</h3><p class="small-note">请通过 HTTP 服务器打开本页（例如 <code>python -m http.server</code>），而不是直接双击打开 index.html。错误：${esc(err.message)}</p></div>`;
    return;
  }
  // defaults
  const euroMatches = matchesForComp("euro2024");
  const final = euroMatches.find((m) => m.stage === "Final");
  state.matchComp = "euro2024";
  state.matchId = (final || euroMatches[euroMatches.length - 1] || state.matches[0]).id;
  state.playerComp = "euro2024";
  state.playerTeam = "ALL";
  state.playerQuery = "";
  state.playerSort = "xGxA90";
  state.minMinutes = true;
  state.teamComp = "euro2024";
  state.team = defaultTeam("euro2024");

  renderHero();
  renderOverview();
  renderMatchControl();
  renderMatch();
  renderPlayerControls();
  renderPlayerList();
  renderTeamControls();
  renderTeams();
  renderModel();
  renderData();
  attachEvents();
  const hash = location.hash.replace("#", "");
  const defaultTab = "matches";
  if (TABS[hash]) switchTab(hash, false);
  else switchTab(defaultTab, false);
}

init();
