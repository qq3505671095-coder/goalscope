(() => {
  "use strict";

  const $ = (selector, root = document) => root.querySelector(selector);
  const $$ = (selector, root = document) => Array.from(root.querySelectorAll(selector));
  const COMP_CN = { euro2024: "欧洲杯 2024", wc2022: "世界杯 2022" };
  const STAGE_CN = {
    "Group Stage": "小组赛",
    "Round of 16": "1/8 决赛",
    "Quarter-finals": "1/4 决赛",
    "Semi-finals": "半决赛",
    Final: "决赛",
    "3rd Place Final": "季军赛",
  };
  const BODY_CN = { "Right Foot": "右脚", "Left Foot": "左脚", Head: "头球", Header: "头球", Other: "其他", Penalty: "点球" };
  const PLAYER_PAGE_SIZE = 50;
  let uid = 0;

  const state = {
    meta: null,
    matches: [],
    matchShots: {},
    briefs: {},
    players: [],
    playerShots: {},
    teams: [],
    model: null,
    dq: null,
    view: "matches",
    matchComp: "euro2024",
    matchId: null,
    matchQuery: "",
    shotFilter: "all",
    playerComp: "euro2024",
    playerTeam: "ALL",
    playerPos: "ALL",
    playerSort: "xGxA90",
    playerQuery: "",
    minMinutes: true,
    playerId: null,
    compareId: null,
    playerPage: 1,
    teamComp: "euro2024",
    team: "Spain",
    watchlist: [],
  };
  const WATCHLIST_KEY = "goalscope.watchlist.v1";
  const VALID_VIEWS = ["matches", "players", "teams", "model", "data"];

  function loadWatchlist() {
    try {
      const raw = localStorage.getItem(WATCHLIST_KEY);
      if (!raw) return [];
      const parsed = JSON.parse(raw);
      if (!Array.isArray(parsed)) return [];
      return parsed.filter((item) => item && typeof item.id === "string");
    } catch {
      return [];
    }
  }
  function saveWatchlist() {
    try {
      localStorage.setItem(WATCHLIST_KEY, JSON.stringify(state.watchlist));
    } catch {
      // Ignore storage quota errors in restricted browsers.
    }
  }
  function isWatched(playerId) {
    return state.watchlist.some((item) => item.id === playerId);
  }
  function toggleWatch(player) {
    if (!player) return;
    if (isWatched(player.id)) {
      state.watchlist = state.watchlist.filter((item) => item.id !== player.id);
    } else {
      state.watchlist.unshift({
        id: player.id,
        comp: player.comp,
        name: player.name,
        teamCn: player.teamCn || player.team,
        pos: player.pos || "",
        note: "",
        addedAt: new Date().toISOString().slice(0, 10),
      });
    }
    saveWatchlist();
    renderWatchlistBar();
    renderPlayerDossier();
  }
  function flashBtn(button, label) {
    if (!button) return;
    if (!button.dataset.origLabel) button.dataset.origLabel = button.textContent;
    button.textContent = label;
    clearTimeout(button._flashTimer);
    button._flashTimer = setTimeout(() => { button.textContent = button.dataset.origLabel; }, 1600);
  }
  function downloadJson(filename, payload) {
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1200);
  }
  function parseHash() {
    const raw = location.hash.replace(/^#\/?/, "");
    const [viewPart, queryPart] = raw.split("?");
    const view = VALID_VIEWS.includes(viewPart) ? viewPart : "matches";
    const params = new URLSearchParams(queryPart || "");
    return { view, params };
  }
  function buildShareHash(view = state.view) {
    const params = new URLSearchParams();
    if (view === "matches") {
      if (state.matchComp) params.set("comp", state.matchComp);
      if (state.matchId) params.set("match", String(state.matchId));
    } else if (view === "players") {
      if (state.playerComp) params.set("comp", state.playerComp);
      if (state.playerId) params.set("player", state.playerId);
      if (state.compareId) params.set("compare", state.compareId);
    } else if (view === "teams") {
      if (state.teamComp) params.set("comp", state.teamComp);
      if (state.team) params.set("team", state.team);
    }
    const qs = params.toString();
    return `#${view}${qs ? `?${qs}` : ""}`;
  }
  function syncHash() {
    history.replaceState(null, "", buildShareHash(state.view));
  }
  function applyHashState() {
    const { view, params } = parseHash();
    const comp = params.get("comp");
    if (view === "matches") {
      const mid = Number(params.get("match"));
      const m = Number.isFinite(mid) ? state.matches.find((item) => item.id === mid) : null;
      if (m) {
        state.matchComp = m.comp;
        state.matchId = m.id;
      } else if (comp && COMP_CN[comp]) {
        state.matchComp = comp;
        state.matchId = defaultMatch(comp).id;
      }
    } else if (view === "players") {
      if (comp && COMP_CN[comp]) state.playerComp = comp;
      const pid = params.get("player");
      if (pid && state.players.some((p) => p.id === pid)) {
        const p = state.players.find((item) => item.id === pid);
        state.playerComp = p.comp;
        state.playerId = p.id;
        if (Number(p.min || 0) < 270) state.minMinutes = false;
      }
      const cid = params.get("compare");
      if (cid && state.players.some((p) => p.id === cid && p.comp === state.playerComp)) {
        state.compareId = cid;
      }
    } else if (view === "teams") {
      if (comp && COMP_CN[comp]) state.teamComp = comp;
      const tm = params.get("team");
      if (tm && state.teams.some((t) => t.comp === state.teamComp && t.team === tm)) {
        state.team = tm;
      }
    }
    return view;
  }
  async function copyShareLink(button, view = state.view) {
    const url = `${location.origin}${location.pathname}${buildShareHash(view)}`;
    try {
      await navigator.clipboard.writeText(url);
      flashBtn(button, "已复制链接");
    } catch {
      window.prompt("复制以下链接：", url);
    }
  }
  function renderWatchlistBar() {
    const bar = $("#watchlistBar");
    if (!bar) return;
    const chips = state.watchlist
      .map(
        (item) =>
          `<span class="watch-chip"><button type="button" class="watch-jump" data-watch-jump="${esc(item.id)}">${esc(item.name)}<small>${esc(item.teamCn || "")}</small></button><button type="button" class="watch-del" data-watch-del="${esc(item.id)}" aria-label="移除 ${esc(item.name)}">×</button></span>`
      )
      .join("");
    bar.innerHTML = `
      <div class="watch-row">
        <div class="watch-head"><strong>关注清单</strong><span class="watch-count">${state.watchlist.length} 人</span></div>
        <div class="watch-chips">${chips || '<span class="small-note">在右侧球探档案点「加入关注清单」，本地保存后可导出 JSON 与团队共享。</span>'}</div>
        <div class="watch-actions">
          <button type="button" class="print-btn" id="exportWatchlistBtn">导出 JSON</button>
          <label class="print-btn file-label">导入 JSON<input type="file" id="importWatchlistInput" accept="application/json,.json" hidden></label>
          ${state.watchlist.length ? '<button type="button" class="print-btn" id="clearWatchlistBtn">清空</button>' : ""}
        </div>
      </div>`;
  }

  const esc = (value) =>
    String(value ?? "").replace(/[&<>"']/g, (char) => ({
      "&": "&amp;",
      "<": "&lt;",
      ">": "&gt;",
      '"': "&quot;",
      "'": "&#39;",
    }[char]));
  const num = (value, digits = 2) => {
    if (value === null || value === undefined || Number.isNaN(Number(value))) return "—";
    return Number(value).toFixed(digits);
  };
  const int = (value) => {
    if (value === null || value === undefined || Number.isNaN(Number(value))) return "—";
    return Math.round(Number(value)).toLocaleString("en-US");
  };
  const signed = (value, digits = 2) => {
    if (value === null || value === undefined || Number.isNaN(Number(value))) return "—";
    const n = Number(value);
    return `${n > 0 ? "+" : ""}${n.toFixed(digits)}`;
  };
  const teamDiff = (team) => Number(team.xGPm || 0) - Number(team.xGAPm || 0);
  const stageCn = (stage) => STAGE_CN[stage] || stage || "";
  const shortName = (name) => String(name || "").split(/\s+/).slice(-1)[0] || name || "";
  const debounce = (fn, delay = 120) => {
    let timer = null;
    return (...args) => {
      clearTimeout(timer);
      timer = setTimeout(() => fn(...args), delay);
    };
  };

  function showError(message) {
    $(".match-main").innerHTML = `<div class="panel"><div class="panel-body"><h2>页面加载失败</h2><p class="small-note">${esc(message)}</p></div></div>`;
  }

  const tip = $("#tooltip");
  function moveTip(event) {
    if (!tip) return;
    const rect = tip.getBoundingClientRect();
    let x = event.clientX + 14;
    let y = event.clientY + 14;
    if (x + rect.width > innerWidth - 8) x = event.clientX - rect.width - 14;
    if (y + rect.height > innerHeight - 8) y = event.clientY - rect.height - 14;
    tip.style.left = `${Math.max(6, x)}px`;
    tip.style.top = `${Math.max(6, y)}px`;
  }
  function showTip(html, event) {
    if (!tip) return;
    tip.innerHTML = html;
    tip.classList.add("show");
    moveTip(event);
  }
  document.addEventListener("mouseover", (event) => {
    const node = event.target.closest("[data-tip]");
    if (node) showTip(node.getAttribute("data-tip"), event);
  });
  document.addEventListener("mousemove", (event) => {
    if (tip?.classList.contains("show")) moveTip(event);
  });
  document.addEventListener("mouseout", (event) => {
    if (event.target.closest("[data-tip]")) tip?.classList.remove("show");
  });

  async function loadData() {
    const files = ["meta", "matches", "match_shots", "players", "player_shots", "teams", "model", "briefs", "dq"];
    const results = await Promise.all(
      files.map(async (name) => {
        const response = await fetch(`data/${name}.json`, { cache: "no-store" });
        if (!response.ok) throw new Error(`${name}.json: ${response.status}`);
        return response.json();
      })
    );
    const [meta, matches, matchShots, players, playerShots, teams, model, briefs, dq] = results;
    Object.assign(state, { meta, matches, matchShots, players, playerShots, teams, model, briefs, dq });
  }

  function matchesForComp(comp) {
    return state.matches
      .filter((match) => match.comp === comp)
      .sort((a, b) => b.date.localeCompare(a.date) || b.id - a.id);
  }
  function defaultMatch(comp) {
    const list = state.matches.filter((match) => match.comp === comp);
    return list.find((match) => match.stage === "Final") || matchesForComp(comp)[0];
  }
  function filteredMatches() {
    const query = state.matchQuery.trim().toLowerCase();
    return matchesForComp(state.matchComp).filter((match) => {
      if (!query) return true;
      return `${match.h} ${match.a} ${match.hc} ${match.ac} ${match.stage} ${match.stageCn || ""} ${match.date} ${match.stadium || ""}`
        .toLowerCase()
        .includes(query);
    });
  }

  function renderMatchCompTabs() {
    $("#matchCompTabs").innerHTML = Object.entries(COMP_CN)
      .map(([comp, label]) => {
        const count = state.matches.filter((match) => match.comp === comp).length;
        return `<button type="button" class="${state.matchComp === comp ? "active" : ""}" data-match-comp="${comp}"><b>${esc(label)}</b>${count} 场</button>`;
      })
      .join("");
  }
  function renderMobileMatchPickers() {
    const comp = $("#mobileComp");
    const match = $("#mobileMatch");
    if (!comp || !match) return;
    comp.innerHTML = Object.entries(COMP_CN)
      .map(([key, label]) => `<option value="${key}">${esc(label)}</option>`)
      .join("");
    comp.value = state.matchComp;
    const list = matchesForComp(state.matchComp);
    match.innerHTML = list
      .map(
        (item) =>
          `<option value="${item.id}">${item.date.slice(5)}，${stageCn(item.stage)}，${esc(item.hc)} ${item.hs}–${item.as} ${esc(item.ac)}</option>`
      )
      .join("");
    match.value = String(state.matchId);
  }
  function renderMatchList() {
    const list = filteredMatches();
    $("#matchCount").textContent = `${list.length} 场，${COMP_CN[state.matchComp]}`;
    $("#matchList").innerHTML = list
      .map(
        (match) => `<button type="button" class="match-item ${match.id === state.matchId ? "selected" : ""}" data-match-id="${match.id}">
          <span class="m-stage">${esc(match.date)}，${esc(stageCn(match.stage))}</span>
          <strong><span>${esc(match.hc)} <em>vs</em> ${esc(match.ac)}</span><b>${match.hs}–${match.as}</b></strong>
          <small>xG ${num(match.hx, 2)} – ${num(match.ax, 2)}${match.stadium ? `，${esc(match.stadium)}` : ""}</small>
        </button>`
      )
      .join("") || '<p class="small-note">没有匹配的比赛。</p>';
  }
  function setMatchComp(comp) {
    if (!COMP_CN[comp]) return;
    state.matchComp = comp;
    state.matchQuery = "";
    $("#matchSearch").value = "";
    state.matchId = defaultMatch(comp).id;
    state.shotFilter = "all";
    renderMatchCompTabs();
    renderMatchList();
    renderMobileMatchPickers();
    renderMatchView();
  }
  function setMatch(id) {
    const found = state.matches.find((match) => match.id === Number(id));
    if (!found) return;
    if (found.comp !== state.matchComp) state.matchComp = found.comp;
    state.matchId = found.id;
    state.shotFilter = "all";
    renderMatchCompTabs();
    renderMatchList();
    renderMobileMatchPickers();
    renderMatchView();
  }

  function shotObjects(data) {
    return (data.shots || []).map((shot) => ({
      t: shot[0],
      x: shot[1],
      y: shot[2],
      xg: shot[3],
      goal: shot[4],
      player: shot[5],
      side: shot[6],
      body: shot[7],
    }));
  }
  function filteredShots(data) {
    const shots = shotObjects(data);
    if (state.shotFilter === "home") return shots.filter((shot) => shot.side === 0);
    if (state.shotFilter === "away") return shots.filter((shot) => shot.side === 1);
    if (state.shotFilter === "goals") return shots.filter((shot) => shot.goal);
    return shots;
  }

  function cmpRow(name, left, right, format = (v) => num(v, 2)) {
    const a = Number(left) || 0;
    const b = Number(right) || 0;
    const total = a + b;
    const leftWidth = total > 0 ? Math.max(4, (a / total) * 100) : 50;
    return `<div class="cmp-row">
      <div class="lv">${esc(left === null || left === undefined ? "—" : format(left))}</div>
      <div><div class="cmp-name">${esc(name)}</div><div class="cmp-track"><div class="l" style="width:${leftWidth}%"></div><div class="r" style="width:${100 - leftWidth}%"></div></div></div>
      <div class="rv">${esc(right === null || right === undefined ? "—" : format(right))}</div>
    </div>`;
  }

  function renderMatchView() {
    const info = state.matches.find((match) => match.id === Number(state.matchId));
    const data = state.matchShots[String(state.matchId)];
    const brief = state.briefs[String(state.matchId)];
    if (!info || !data) return;
    $("#matchBreadcrumb").innerHTML = [
      COMP_CN[info.comp],
      stageCn(info.stage),
      info.date,
      info.stadium || "球场未记录",
    ]
      .map((item) => `<span>${esc(item)}</span>`)
      .join("");

    $("#matchHero").innerHTML = `
      <div class="match-hero-top">
        <span class="match-kicker">比赛简报</span>
        <div class="heading-actions no-print">
          <button class="print-btn" type="button" id="copyMatchLinkBtn">复制链接</button>
          <button class="print-btn" type="button" data-print="match">打印 / 导出 PDF</button>
        </div>
      </div>
      <div class="scoreline">
        <div class="score-team"><b>${esc(data.hc)}</b><span>${esc(data.h)}</span></div>
        <div class="score-number">${data.hs}–${data.as}</div>
        <div class="score-team away"><b>${esc(data.ac)}</b><span>${esc(data.a)}</span></div>
      </div>
      <div class="xg-line"><span>期望进球 xG</span><b>${num(data.hx, 2)}</b><span>–</span><b>${num(data.ax, 2)}</b><span class="diff">差 ${signed(data.hx - data.ax, 2)}</span></div>`;

    $("#matchBrief").innerHTML = brief
      ? `<div class="brief-meta"><span class="brief-tag">${esc(brief.tag)}</span><span class="source">自动比赛简报，基于比赛事件与 xG</span></div>
         <h1>${esc(brief.headline)}</h1>
         <p>${esc(brief.body)}</p>
         <ul>${(brief.bullets || []).map((item) => `<li>${esc(item)}</li>`).join("")}</ul>
         <p class="brief-note">${esc(brief.note || "")}</p>`
      : `<h1>${esc(data.hc)} ${data.hs}–${data.as} ${esc(data.ac)}</h1><p>这场比赛没有保存自动简报。</p>`;

    const hShots = data.hsh ?? info.hsh ?? 0;
    const aShots = data.ash ?? info.ash ?? 0;
    const hPerShot = hShots ? data.hx / hShots : null;
    const aPerShot = aShots ? data.ax / aShots : null;
    const hPct = data.hsT?.pp;
    const aPct = data.asT?.pp;
    $("#matchFacts").innerHTML = `
      <div class="panel-head"><h2>比赛事实</h2><span>${esc(data.hc)} vs ${esc(data.ac)}</span></div>
      <div class="fact-block">
        <span class="fact-label">结果相对 xG</span>
        <div class="fact-number">${signed((data.hs - data.as) - (data.hx - data.ax), 2)}</div>
        <div class="fact-sub">净胜球差减去 xG 差，正值代表实际比分比机会质量更偏向主队</div>
      </div>
      <div class="fact-block">
        <span class="fact-label">关键对比</span>
        <div class="cmp-list">
          ${cmpRow("射门", hShots, aShots, (v) => num(v, 0))}
          ${cmpRow("大机会（xG≥0.3）", data.hb ?? info.hb, data.ab ?? info.ab, (v) => num(v, 0))}
          ${cmpRow("每脚射门 xG", hPerShot, aPerShot, (v) => num(v, 3))}
          ${cmpRow("传球成功率", hPct, aPct, (v) => (v == null ? "—" : `${num(v, 1)}%`))}
          ${cmpRow("高位夺回", data.hsT?.ht, data.asT?.ht, (v) => num(v, 0))}
        </div>
      </div>
      <div class="fact-block">
        <span class="fact-label">机会质量</span>
        <div class="fact-sub">xG 衡量射门位置、角度与情境的平均进球概率；低 xG 赢球不等于运气，高 xG 也不等于“应得胜利”。</div>
      </div>`;

    renderMatchVisuals();
    $("#matchRace").innerHTML = raceSVG(data);
    const last = data.cum?.[data.cum.length - 1];
    $("#raceSub").textContent = last ? `全场累计，终值 ${num(last[1], 2)} – ${num(last[2], 2)}` : "";
  }

  function renderMatchVisuals() {
    const info = state.matches.find((match) => match.id === Number(state.matchId));
    const data = state.matchShots[String(state.matchId)];
    if (!info || !data) return;
    const shots = filteredShots(data);
    $("#matchPitch").innerHTML = pitchSVG(shots, {
      mode: "match",
      homeName: data.hc,
      awayName: data.ac,
    });
    $("#pitchLegend").innerHTML = `
      <span><i style="background:#c5522c"></i>${esc(data.hc)} ${data.hs}</span>
      <span><i style="background:#2f7d83"></i>${esc(data.ac)} ${data.as}</span>
      <span><i class="hollow"></i>未进</span>
      <span><i class="ring"></i>进球</span>
      <span>圆面积随 xG 增大，点按查看细节</span>`;
    const rows = shots
      .slice()
      .sort((a, b) => a.t - b.t)
      .map((shot) => {
        const team = shot.side === 0 ? data.hc : data.ac;
        const sideClass = shot.side === 0 ? "tag-side-home" : "tag-side-away";
        return `<tr>
          <td class="num">${Math.floor(shot.t)}'</td>
          <td>${esc(shot.player || "—")}</td>
          <td class="${sideClass}">${esc(team)}</td>
          <td class="num">${num(shot.xg, 3)}</td>
          <td>${esc(BODY_CN[shot.body] || shot.body || "—")}</td>
          <td><span class="${shot.goal ? "tag-goal" : "tag-miss"}">${shot.goal ? "进球" : "未进"}</span></td>
        </tr>`;
      })
      .join("");
    $("#shotTable").innerHTML = `
      <thead><tr><th class="num">分钟</th><th>球员</th><th>球队</th><th class="num">xG</th><th>部位</th><th>结果</th></tr></thead>
      <tbody>${rows || '<tr><td colspan="6">当前筛选没有射门。</td></tr>'}</tbody>`;
    $$("#shotFilters button").forEach((button) => {
      button.classList.toggle("active", button.dataset.shotFilter === state.shotFilter);
    });
  }

  function pitchSVG(shotObjs, opts = {}) {
    const W = 520;
    const H = 440;
    const scale = 5.4;
    const x0 = 52;
    const goalY = 96;
    const px = (y) => x0 + y * scale;
    const py = (x) => goalY + (120 - x) * scale;
    const cid = `scope-pitch-${++uid}`;
    const mode = opts.mode || "match";
    const homeColor = "#c5522c";
    const awayColor = "#2f7d83";
    let s = `<svg viewBox="0 0 ${W} ${H}" class="pitch-svg" role="img" aria-label="${esc(opts.player ? `${opts.player} 射门图` : "比赛射门图")}">`;
    s += `<defs><clipPath id="${cid}"><rect x="${x0 - 2}" y="${goalY}" width="${80 * scale + 4}" height="${420 - goalY + 4}" rx="2"/></clipPath></defs>`;
    s += `<rect width="${W}" height="${H}" rx="3" fill="#0c3b2b"/>`;
    for (let i = 0; i < 7; i++) {
      s += `<rect x="${x0 - 2}" y="${goalY + i * 46.5}" width="${80 * scale + 4}" height="46.5" fill="${i % 2 ? "#104a35" : "#0d412f"}"/>`;
    }
    let g = `<g fill="none" stroke="#f6f3ea" stroke-opacity="0.34" stroke-width="1.6">`;
    g += `<rect x="${x0}" y="${goalY}" width="${80 * scale}" height="${420 - goalY}"/>`;
    g += `<rect x="${px(18)}" y="${goalY}" width="${44 * scale}" height="${py(102) - goalY}"/>`;
    g += `<rect x="${px(30)}" y="${goalY}" width="${20 * scale}" height="${py(114) - goalY}"/>`;
    g += `<circle cx="${px(40)}" cy="${py(108)}" r="3" fill="#f6f3ea" stroke="none"/>`;
    const arcR = 9.15 * scale;
    const arcDy = py(102) - py(108);
    const arcDx = Math.sqrt(Math.max(0, arcR * arcR - arcDy * arcDy));
    g += `<path d="M ${px(40) - arcDx} ${py(102)} A ${arcR} ${arcR} 0 0 0 ${px(40) + arcDx} ${py(102)}"/>`;
    g += `</g>`;
    const goalLeft = px(36);
    const goalRight = px(44);
    g += `<g fill="none" stroke="#ffffff" stroke-opacity="0.72" stroke-width="1.5">`;
    g += `<rect x="${goalLeft}" y="${goalY - 22}" width="${goalRight - goalLeft}" height="22"/>`;
    for (let i = 1; i < 4; i++) {
      const gx = (goalLeft + goalRight) / 2 + ((i - 2) * (goalRight - goalLeft)) / 4;
      g += `<line x1="${gx}" y1="${goalY - 22}" x2="${gx}" y2="${goalY}"/>`;
    }
    for (let i = 1; i < 3; i++) {
      const gy = goalY - 22 + (22 * i) / 3;
      g += `<line x1="${goalLeft}" y1="${gy}" x2="${goalRight}" y2="${gy}"/>`;
    }
    g += `</g>`;
    const ordered = [...shotObjs].sort((a, b) => Number(a.goal) - Number(b.goal));
    for (const shot of ordered) {
      const cx = px(shot.y);
      const cy = py(shot.x);
      const r = Math.max(4.2, 3.8 + Math.sqrt(Math.max(0, shot.xg || 0)) * 13.5);
      const color = mode === "match" ? (shot.side === 0 ? homeColor : awayColor) : homeColor;
      const teamName = mode === "match" ? (shot.side === 0 ? opts.homeName : opts.awayName) : shot.player || opts.player || "";
      const tooltip = `<b>${esc(shot.player || opts.player || "—")}</b> · ${Math.floor(shot.t)}'<br>xG ${num(shot.xg, 3)} · ${shot.goal ? "进球" : "未进"}${shot.body ? ` · ${esc(BODY_CN[shot.body] || shot.body)}` : ""}<br>${esc(teamName || "")}`;
      if (shot.goal) {
        g += `<circle cx="${cx.toFixed(1)}" cy="${cy.toFixed(1)}" r="${(r + 3).toFixed(1)}" fill="none" stroke="${color}" stroke-width="1.5" opacity="0.7" data-tip="${esc(tooltip)}"/>`;
        g += `<circle cx="${cx.toFixed(1)}" cy="${cy.toFixed(1)}" r="${r.toFixed(1)}" fill="${color}" fill-opacity="0.96" stroke="#fff8ef" stroke-width="1.7" data-tip="${esc(tooltip)}"/>`;
      } else {
        g += `<circle cx="${cx.toFixed(1)}" cy="${cy.toFixed(1)}" r="${r.toFixed(1)}" fill="${color}" fill-opacity="0.28" stroke="${color}" stroke-width="1.4" data-tip="${esc(tooltip)}"/>`;
      }
    }
    s += `<g clip-path="url(#${cid})">${g}</g>`;
    s += `<g opacity="0.8"><line x1="26" y1="408" x2="26" y2="380" stroke="#f6f3ea" stroke-width="1.5"/><path d="M 22 386 L 26 379 L 30 386" fill="none" stroke="#f6f3ea" stroke-width="1.5"/><text x="26" y="424" text-anchor="middle" font-size="9.5" fill="#f6f3ea" opacity="0.78" font-family="Segoe UI, sans-serif">进攻</text></g>`;
    s += `<text x="${W - 18}" y="26" text-anchor="end" font-size="10.5" fill="#f6f3ea" opacity="0.55" font-family="Segoe UI, sans-serif">${esc(mode === "match" ? `${opts.homeName} vs ${opts.awayName}` : "球员射门图")}</text>`;
    s += `</svg>`;
    return s;
  }

  function raceSVG(data) {
    const cum = data.cum || [];
    if (!cum.length) return "";
    const W = 960;
    const H = 300;
    const L = 50;
    const R = 116;
    const T = 20;
    const B = 38;
    const last = cum[cum.length - 1];
    const maxT = Math.max(90, Math.ceil(last[0] / 5) * 5);
    const maxY = Math.max(1, Math.ceil(Math.max(last[1], last[2]) * 2) / 2);
    const x = (t) => L + (t / maxT) * (W - L - R);
    const y = (v) => T + (1 - v / maxY) * (H - T - B);
    let s = `<svg viewBox="0 0 ${W} ${H}" class="race-svg" role="img" aria-label="累计 xG 走势">`;
    for (let i = 0; i <= 4; i++) {
      const value = (maxY * i) / 4;
      s += `<line x1="${L}" x2="${W - R}" y1="${y(value)}" y2="${y(value)}" class="grid-line"/>`;
      s += `<text x="${L - 8}" y="${y(value) + 3}" text-anchor="end" class="axis-text">${num(value, 1)}</text>`;
    }
    const tickStep = maxT > 100 ? 30 : 15;
    for (let t = 0; t <= maxT; t += tickStep) {
      s += `<line x1="${x(t)}" x2="${x(t)}" y1="${H - B}" y2="${H - B + 4}" class="axis-line"/>`;
      s += `<text x="${x(t)}" y="${H - B + 18}" text-anchor="middle" class="axis-text">${t}'</text>`;
    }
    s += `<line x1="${L}" x2="${W - R}" y1="${H - B}" y2="${H - B}" class="axis-line"/>`;
    s += `<text x="${W / 2}" y="${H - 6}" text-anchor="middle" class="axis-title">比赛时间（分钟）</text>`;
    s += `<text x="${L - 36}" y="${T + 4}" class="axis-title" transform="rotate(-90 ${L - 36} ${T + 4})" text-anchor="end">累计 xG</text>`;
    function stepPath(index, color) {
      let d = `M ${x(cum[0][0])} ${y(cum[0][index])}`;
      for (let i = 1; i < cum.length; i++) {
        d += ` L ${x(cum[i][0])} ${y(cum[i - 1][index])} L ${x(cum[i][0])} ${y(cum[i][index])}`;
      }
      return `<path d="${d}" fill="none" stroke="${color}" stroke-width="2.3" stroke-linejoin="round" stroke-linecap="round"/>`;
    }
    s += stepPath(1, "#c5522c");
    s += stepPath(2, "#2f7d83");
    const shots = data.shots || [];
    for (let i = 0; i < shots.length; i++) {
      if (!shots[i][4]) continue;
      const side = shots[i][6];
      s += `<circle cx="${x(cum[i + 1][0])}" cy="${y(cum[i + 1][1 + side])}" r="4" fill="${side === 0 ? "#c5522c" : "#2f7d83"}" stroke="#fffdf8" stroke-width="1.3" data-tip="${esc(shots[i][5])} ${Math.floor(shots[i][0])}' 进球"/>`;
    }
    s += `<text x="${x(last[0]) + 8}" y="${y(last[1]) + 4}" font-size="11.5" font-weight="700" fill="#c5522c">${esc(data.hc)} ${num(last[1], 2)}</text>`;
    s += `<text x="${x(last[0]) + 8}" y="${y(last[2]) + 4}" font-size="11.5" font-weight="700" fill="#2f7d83">${esc(data.ac)} ${num(last[2], 2)}</text>`;
    s += `</svg>`;
    return s;
  }

  function playerPositions() {
    return Array.from(new Set(state.players.filter((player) => player.comp === state.playerComp).map((player) => player.pos).filter(Boolean))).sort();
  }
  function playerTeams() {
    return Array.from(new Set(state.players.filter((player) => player.comp === state.playerComp).map((player) => player.team).filter(Boolean))).sort();
  }
  function renderPlayerControls() {
    $("#playerComp").innerHTML = Object.entries(COMP_CN)
      .map(([key, label]) => `<option value="${key}">${esc(label)}</option>`)
      .join("");
    $("#playerComp").value = state.playerComp;
    const teamSelect = $("#playerTeam");
    teamSelect.innerHTML =
      '<option value="ALL">全部球队</option>' +
      playerTeams()
        .map((team) => {
          const label = state.players.find((player) => player.comp === state.playerComp && player.team === team)?.teamCn || team;
          return `<option value="${esc(team)}">${esc(label)}</option>`;
        })
        .join("");
    if (!Array.from(teamSelect.options).some((option) => option.value === state.playerTeam)) state.playerTeam = "ALL";
    teamSelect.value = state.playerTeam;
    const posSelect = $("#playerPos");
    posSelect.innerHTML =
      '<option value="ALL">全部位置</option>' +
      playerPositions()
        .map((pos) => `<option value="${esc(pos)}">${esc(pos)}</option>`)
        .join("");
    if (!Array.from(posSelect.options).some((option) => option.value === state.playerPos)) state.playerPos = "ALL";
    posSelect.value = state.playerPos;
    $("#playerSort").value = state.playerSort;
    $("#minMinToggle").checked = state.minMinutes;
    $("#playerSearch").value = state.playerQuery;
  }
  function filteredPlayers() {
    const query = state.playerQuery.trim().toLowerCase();
    let list = state.players.filter((player) => player.comp === state.playerComp);
    if (state.playerTeam !== "ALL") list = list.filter((player) => player.team === state.playerTeam);
    if (state.playerPos !== "ALL") list = list.filter((player) => player.pos === state.playerPos);
    if (state.minMinutes) list = list.filter((player) => Number(player.min || 0) >= 270);
    if (query) {
      list = list.filter((player) =>
        `${player.name} ${player.team} ${player.teamCn} ${player.teamCn || player.team} ${player.pos} ${player.position || ""}`.toLowerCase().includes(query)
      );
    }
    const key = state.playerSort;
    return list.sort((a, b) => (Number(b[key]) || 0) - (Number(a[key]) || 0) || String(a.name).localeCompare(String(b.name)));
  }
  function renderPlayerList() {
    const list = filteredPlayers();
    $("#playerCount").textContent = `${list.length} 名球员`;
    if (!list.some((player) => player.id === state.playerId)) {
      state.playerId = list.length ? list[0].id : null;
      state.compareId = null;
      state.playerPage = 1;
    }
    const maxPage = Math.max(1, Math.ceil(list.length / PLAYER_PAGE_SIZE));
    state.playerPage = Math.min(state.playerPage, maxPage);
    const start = (state.playerPage - 1) * PLAYER_PAGE_SIZE;
    const rows = list
      .slice(start, start + PLAYER_PAGE_SIZE)
      .map((player, index) => {
        const selected = player.id === state.playerId;
        return `<tr data-player-id="${esc(player.id)}" class="${selected ? "selected" : ""}">
          <td class="num">${start + index + 1}</td>
          <td><span class="player-name">${esc(player.name)}</span><br><span class="player-team">${esc(player.pos || "")}${player.position ? ` · ${esc(player.position)}` : ""}</span></td>
          <td><span class="player-team">${esc(player.teamCn || player.team)}</span></td>
          <td class="num">${num(player.min, 0)}</td>
          <td class="num">${num(player.G, 0)}</td>
          <td class="num">${num(player.xG, 2)}</td>
          <td class="num">${num(player.xA, 2)}</td>
          <td class="num"><b>${num(player.xGxA90, 2)}</b></td>
          <td class="num">${num(player.SCA90, 2)}</td>
        </tr>`;
      })
      .join("");
    $("#playerTable").innerHTML = `
      <table class="data-table">
        <thead><tr><th class="num">#</th><th>球员</th><th>球队</th><th class="num">分钟</th><th class="num">进球</th><th class="num">xG</th><th class="num">xA</th><th class="num">xG+xA / 90</th><th class="num">SCA / 90</th></tr></thead>
        <tbody>${rows || '<tr><td colspan="9">没有符合筛选条件的球员。</td></tr>'}</tbody>
      </table>`;
    $("#playerPager").innerHTML = `<span>${list.length ? `第 ${state.playerPage} / ${maxPage} 页` : "无结果"}</span><button type="button" data-player-page="prev" ${state.playerPage <= 1 ? "disabled" : ""}>上一页</button><button type="button" data-player-page="next" ${state.playerPage >= maxPage ? "disabled" : ""}>下一页</button>`;
    renderPlayerDossier();
  }

  const PCT_LABELS = [
    ["xg_p90", "xG / 90"],
    ["xa_p90", "xA / 90"],
    ["xg_xa_p90", "xG+xA / 90"],
    ["sca_p90", "SCA / 90"],
    ["shots_p90", "射门 / 90"],
    ["xg_per_shot", "每射 xG"],
    ["progressive_passes_p90", "推进传球 / 90"],
    ["pressures_p90", "压迫 / 90"],
  ];
  function renderPlayerDossier() {
    const player = state.players.find((item) => item.id === state.playerId);
    const node = $("#playerDossier");
    if (!player) {
      node.innerHTML = '<div class="panel-body"><p class="small-note">选择一名球员查看球探档案。</p></div>';
      return;
    }
    if (state.compareId === player.id) state.compareId = null;
    const compare = state.compareId ? state.players.find((item) => item.id === state.compareId && item.comp === player.comp) : null;
    if (!compare) state.compareId = null;
    const shots = (state.playerShots[player.id] || []).map((shot) => ({
      t: shot[0],
      x: shot[1],
      y: shot[2],
      xg: shot[3],
      goal: shot[4],
      player: player.name,
    }));
    const ciText = player.ciLow != null
      ? `95% CI [${num(player.ciLow, 2)}, ${num(player.ciHigh, 2)}] · 按比赛 bootstrap 2,000 次`
      : "出场不足 270 分钟，未计算区间";
    const pctRows = PCT_LABELS.filter(([key]) => player.pct?.[key] != null)
      .map(
        ([key, label]) =>
          `<div class="pct-bar-row"><span class="lbl">${esc(label)}</span><div class="pct-track"><div class="pct-fill" style="width:${Math.max(2, player.pct[key])}%"></div></div><span class="val">${Math.round(player.pct[key])}</span></div>`
      )
      .join("");
    const pctTop = PCT_LABELS.map(([key, label]) => ({ label, value: player.pct?.[key] }))
      .filter((item) => item.value != null)
      .sort((a, b) => b.value - a.value)
      .slice(0, 2);
    const summary = pctTop.length
      ? `${player.name} 在本赛事同位置且 ≥270 分钟球员池中，${pctTop.map((item) => `${item.label}第 ${Math.round(item.value)} 百分位`).join("、")}。xG+xA/90 为 ${num(player.xGxA90, 2)}${player.ciLow != null ? `（95% CI [${num(player.ciLow, 2)}, ${num(player.ciHigh, 2)}]）` : ""}。这些描述风格与产出，不是球员能力排名。`
      : `${player.name} 的百分位样本不足，先看原始每 90 指标和比赛背景。`;
    const similar = (player.similar || [])
      .map(
        (item) =>
          `<button class="similar-chip" type="button" data-similar="${esc(item.id)}">${esc(item.name)}<small>${Math.round((item.similarity || 0) * 100)}%</small></button>`
      )
      .join("");
    const candidates = state.players
      .filter((item) => item.comp === player.comp && Number(item.min || 0) >= 270 && item.id !== player.id)
      .sort((a, b) => (Number(b.xGxA90) || 0) - (Number(a.xGxA90) || 0));
    const options = candidates
      .map(
        (item) =>
          `<option value="${esc(item.id)}" ${item.id === state.compareId ? "selected" : ""}>${esc(item.name)} · ${esc(item.teamCn || item.team)}</option>`
      )
      .join("");
    const shots90 = (item) => (item?.min ? (Number(item.S || 0) / item.min) * 90 : null);
    const compareDefs = [
      ["出场分钟", player.min, compare?.min, 0, false],
      ["xG / 90", player.xG90, compare?.xG90, 2],
      ["xA / 90", player.xA90, compare?.xA90, 2],
      ["xG+xA / 90", player.xGxA90, compare?.xGxA90, 2],
      ["SCA / 90", player.SCA90, compare?.SCA90, 2],
      ["射门 / 90", shots90(player), compare ? shots90(compare) : null, 1],
      ["每射 xG", player.xGperS, compare?.xGperS, 3],
      ["压迫 / 90", player.press90, compare?.press90, 1],
      ["推进传球 / 90", player.progP90, compare?.progP90, 1],
    ];
    const compareRows = compareDefs
      .map(([label, left, right, digits, noWin]) => {
        let leftClass = "";
        let rightClass = "";
        if (compare && !noWin && left != null && right != null) {
          if (Number(left) > Number(right) + 1e-9) leftClass = "win";
          else if (Number(right) > Number(left) + 1e-9) rightClass = "win";
        }
        return `<tr><td>${esc(label)}</td><td class="${leftClass}">${left == null ? "—" : num(left, digits)}</td><td class="${rightClass}">${right == null ? "—" : num(right, digits)}</td></tr>`;
      })
      .join("");
    const watchEntry = state.watchlist.find((item) => item.id === player.id);
    const watched = Boolean(watchEntry);
    node.innerHTML = `
      <div class="dossier-head">
        <div>
          <h2>${esc(player.name)}</h2>
          <div class="dossier-meta">${esc(COMP_CN[player.comp])} · ${esc(player.teamCn || player.team)} · ${esc(player.pos || "")}${player.position ? `（${esc(player.position)}）` : ""} · ${player.mp} 场 / ${num(player.min, 0)} 分钟</div>
        </div>
        <div class="heading-actions no-print">
          <button class="print-btn ${watched ? "is-watched" : ""}" type="button" data-watch-toggle="${esc(player.id)}">${watched ? "已关注" : "加入关注清单"}</button>
          <button class="print-btn" type="button" data-print="player">打印球探报告</button>
        </div>
      </div>
      ${watched ? `<div class="watch-note-box no-print"><label for="watchNoteInput">关注备注（仅存本机，可随 JSON 导出）</label><input id="watchNoteInput" type="text" data-watch-note="${esc(player.id)}" placeholder="例如：右肋接应、待观察对强队压迫" value="${esc(watchEntry.note || "")}"></div>` : ""}
      <div class="metric-strip">
        <div class="metric-cell"><b>${num(player.xG90, 2)}</b><span>xG / 90</span></div>
        <div class="metric-cell"><b>${num(player.xA90, 2)}</b><span>xA / 90</span></div>
        <div class="metric-cell"><b>${num(player.xGxA90, 2)}</b><span>xG+xA / 90</span><small>${player.ciLow != null ? `CI ${num(player.ciLow, 2)}–${num(player.ciHigh, 2)}` : "样本不足"}</small></div>
        <div class="metric-cell"><b>${signed(player.GmxG, 2)}</b><span>进球 − xG</span><small>${player.G} 球 / xG ${num(player.xG, 2)}</small></div>
      </div>
      <div class="scout-summary">${esc(summary)}</div>
      <div class="dossier-section">
        <h3>个人射门图 <span>本赛事全部射门 · 圆越大 xG 越高</span></h3>
        <div class="player-pitch">${shots.length ? pitchSVG(shots, { mode: "player", player: player.name }) : '<p class="small-note">本次赛事没有射门记录。</p>'}</div>
      </div>
      <div class="dossier-section">
        <h3>同赛事同位置百分位 <span>≥270 分钟球员池 · 越高越突出</span></h3>
        <div class="pct-bars">${pctRows || '<p class="small-note">暂无百分位数据。</p>'}</div>
      </div>
      <div class="dossier-section">
        <h3>相似球员 <span>风格余弦相似度 · 不是能力排名</span></h3>
        <div class="similar-chips">${similar || '<p class="small-note">暂无相似球员。</p>'}</div>
      </div>
      <div class="dossier-section no-print">
        <h3>两球员对比 <span>红色 = 该项更高</span></h3>
        <div class="compare-row"><select id="compareSelect" aria-label="选择对比球员"><option value="">选择同赛事球员…</option>${options}</select></div>
        ${compare ? `<table class="compare-table"><thead><tr><th>指标</th><th>${esc(player.name)}</th><th>${esc(compare.name)}</th></tr></thead><tbody>${compareRows}</tbody></table>` : '<p class="dossier-note">选择一名同赛事、≥270 分钟的球员查看并排对比。</p>'}
      </div>
      <p class="dossier-note">xG、xA 为 StatsBomb 口径；点球计入个人 xG。置信区间按比赛重采样 2,000 次。分钟含补时，可能与其他来源略有差异。</p>`;
  }
  function filteredPlayerListForControls() {
    const list = filteredPlayers();
    if (!list.some((player) => player.id === state.playerId)) {
      state.playerId = list.length ? list[0].id : null;
      state.compareId = null;
    }
  }
  function setPlayerComp(comp) {
    state.playerComp = comp;
    state.playerTeam = "ALL";
    state.playerPos = "ALL";
    state.playerId = null;
    state.compareId = null;
    state.playerPage = 1;
    renderPlayerControls();
    renderPlayerList();
  }

  function teamsForComp(comp) {
    return state.teams.filter((team) => team.comp === comp);
  }
  function defaultTeam(comp) {
    const list = teamsForComp(comp);
    const preferred = comp === "euro2024" ? "Spain" : "Argentina";
    return (list.find((team) => team.team === preferred) || [...list].sort((a, b) => teamDiff(b) - teamDiff(a))[0])?.team;
  }
  function renderTeamControls() {
    $("#teamComp").innerHTML = Object.entries(COMP_CN)
      .map(([key, label]) => `<option value="${key}">${esc(label)}</option>`)
      .join("");
    $("#teamComp").value = state.teamComp;
  }
  function renderTeamsView() {
    const list = teamsForComp(state.teamComp);
    if (!list.some((team) => team.team === state.team)) state.team = defaultTeam(state.teamComp);
    const sorted = [...list].sort((a, b) => teamDiff(b) - teamDiff(a));
    const selected = list.find((team) => team.team === state.team);
    const top5 = new Set(sorted.slice(0, 5).map((team) => team.team));
    if (!selected) return;

    const W = 680;
    const H = 450;
    const L = 58;
    const R = 28;
    const T = 24;
    const B = 50;
    const xMax = Math.max(2.4, Math.ceil(Math.max(...list.map((team) => team.xGAPm)) * 2) / 2 + 0.1);
    const yMax = Math.max(3.2, Math.ceil(Math.max(...list.map((team) => team.xGPm)) * 2) / 2);
    const xs = list.map((team) => team.xGAPm).sort((a, b) => a - b);
    const ys = list.map((team) => team.xGPm).sort((a, b) => a - b);
    const median = (values) => (values.length % 2 ? values[(values.length - 1) / 2] : (values[values.length / 2 - 1] + values[values.length / 2]) / 2);
    const mx = median(xs);
    const my = median(ys);
    const x = (value) => L + (value / xMax) * (W - L - R);
    const y = (value) => T + (1 - value / yMax) * (H - T - B);
    let sc = `<svg viewBox="0 0 ${W} ${H}" class="scatter-svg" role="img" aria-label="球队 xG 进攻与防守散点图">`;
    for (let i = 0; i <= 4; i++) {
      const value = (xMax * i) / 4;
      sc += `<line x1="${x(value)}" x2="${x(value)}" y1="${T}" y2="${H - B}" class="grid-line"/>`;
      sc += `<text x="${x(value)}" y="${H - B + 18}" text-anchor="middle" class="axis-text">${num(value, 1)}</text>`;
    }
    for (let i = 0; i <= 4; i++) {
      const value = (yMax * i) / 4;
      sc += `<line x1="${L}" x2="${W - R}" y1="${y(value)}" y2="${y(value)}" class="grid-line"/>`;
      sc += `<text x="${L - 8}" y="${y(value) + 3}" text-anchor="end" class="axis-text">${num(value, 1)}</text>`;
    }
    sc += `<line x1="${x(mx)}" x2="${x(mx)}" y1="${T}" y2="${H - B}" stroke="rgba(23,34,28,.25)" stroke-dasharray="4 5"/>`;
    sc += `<line x1="${L}" x2="${W - R}" y1="${y(my)}" y2="${y(my)}" stroke="rgba(23,34,28,.25)" stroke-dasharray="4 5"/>`;
    sc += `<line x1="${L}" x2="${W - R}" y1="${H - B}" y2="${H - B}" class="axis-line"/>`;
    sc += `<line x1="${L}" x2="${L}" y1="${T}" y2="${H - B}" class="axis-line"/>`;
    sc += `<text x="${(L + W - R) / 2}" y="${H - 8}" text-anchor="middle" class="axis-title">每场 xG 失球（越左防守越好）</text>`;
    sc += `<text x="16" y="${(T + H - B) / 2}" text-anchor="middle" class="axis-title" transform="rotate(-90 16 ${(T + H - B) / 2})">每场 xG 进球（越上进攻越强）</text>`;
    const drawn = [...list].sort((a, b) => Number(a.team === state.team) - Number(b.team === state.team));
    for (const team of drawn) {
      const cx = x(team.xGAPm);
      const cy = y(team.xGPm);
      const radius = 6 + team.matches * 0.72;
      const isSelected = team.team === state.team;
      const fill = isSelected ? "#ae8737" : top5.has(team.team) ? "#c5522c" : "#6d8d74";
      const tooltip = `<b>${esc(team.cn)}</b> ${esc(team.team)}<br>${team.matches} 场 · ${team.wins}胜${team.draws}平${team.losses}负<br>xG ${num(team.xGPm, 2)} / xGA ${num(team.xGAPm, 2)} / 差 ${signed(teamDiff(team), 2)}<br>点击查看雷达图`;
      sc += `<circle data-team="${esc(team.team)}" data-tip="${esc(tooltip)}" cx="${cx}" cy="${cy}" r="${radius}" fill="${fill}" fill-opacity="${isSelected ? 0.95 : 0.82}" stroke="${isSelected ? "#fff8e7" : "#fffdf8"}" stroke-width="${isSelected ? 2.4 : 1.6}" style="cursor:pointer"/>`;
      if (top5.has(team.team) || isSelected) {
        const anchor = cx > W * 0.72 ? "end" : "start";
        const lx = anchor === "end" ? cx - radius - 6 : cx + radius + 6;
        sc += `<text data-team="${esc(team.team)}" data-tip="${esc(tooltip)}" x="${lx}" y="${cy + 4}" text-anchor="${anchor}" font-size="11" font-weight="${isSelected ? 700 : 600}" fill="${isSelected ? "#876417" : "#17221c"}" style="cursor:pointer">${esc(team.cn)}</text>`;
      }
    }
    sc += `</svg>`;
    $("#teamScatter").innerHTML = sc;

    const maxDiff = Math.max(...list.map((team) => Math.abs(teamDiff(team))), 0.5);
    $("#teamRank").innerHTML = `<div class="table-scroll"><table class="data-table"><thead><tr><th class="num">#</th><th>球队</th><th class="num">场</th><th class="num">xG/场</th><th class="num">xGA/场</th><th class="num">xG 差</th><th style="width:22%">规模</th></tr></thead><tbody>${sorted
      .slice(0, 12)
      .map((team, index) => {
        const selectedClass = team.team === state.team ? "selected" : "";
        const width = Math.max(5, Math.min(100, (Math.abs(teamDiff(team)) / maxDiff) * 100));
        return `<tr data-team="${esc(team.team)}" class="${selectedClass}" style="cursor:pointer">
          <td class="num">${index + 1}</td><td><b>${esc(team.cn)}</b> <span class="player-team">${esc(team.team)}</span></td>
          <td class="num">${team.matches}</td><td class="num">${num(team.xGPm, 2)}</td><td class="num">${num(team.xGAPm, 2)}</td>
          <td class="num"><b>${signed(teamDiff(team), 2)}</b></td><td><div class="cmp-track"><div class="l" style="width:${width}%"></div><div class="r" style="width:${100 - width}%"></div></div></td>
        </tr>`;
      })
      .join("")}</tbody></table></div>`;

    const metrics = [
      { label: "xG 进攻", pct: selected.xg_for_pmPct, value: num(selected.xGPm, 2) },
      { label: "xG 防守", pct: selected.xg_against_pmPct, value: num(selected.xGAPm, 2), note: "失球越少越好" },
      { label: "xG 差", pct: selected.xg_diff_pmPct, value: signed(teamDiff(selected), 2) },
      { label: "机会质量", pct: selected.shot_qualityPct, value: num(selected.shotQ, 3) },
      { label: "传球份额", pct: selected.pass_sharePct, value: `${num(selected.passShare * 100, 1)}%` },
      { label: "压迫强度", pct: selected.ppdaPct, value: num(selected.ppda, 1), note: "PPDA 越低越强" },
      { label: "高位夺回", pct: selected.high_turnovers_pmPct, value: `${num(selected.highTO, 1)}/场` },
      { label: "推进传球", pct: selected.progressive_passes_pmPct, value: `${num(selected.progPm, 1)}/场` },
    ];
    $("#teamDetail").innerHTML = `
      <div class="td-head">
        <div><h2>${esc(selected.cn)}</h2><div class="en">${esc(selected.team)} · ${esc(COMP_CN[selected.comp])}</div></div>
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
      <p class="ci-note" style="margin:0 0 10px">xG 差/场 ${signed(teamDiff(selected), 2)} · 按比赛 bootstrap 95% CI [${num(selected.ciLow, 2)}, ${num(selected.ciHigh, 2)}]（${selected.matches} 场；区间较宽，反映样本量有限）</p>
      <div class="radar-wrap">
        <div>${radarSVG(metrics)}</div>
        <div class="pct-list">${metrics
          .map(
            (metric) =>
              `<div class="pct-row"><div class="top"><span>${esc(metric.label)}${metric.note ? ` · ${esc(metric.note)}` : ""}</span><b>${esc(metric.value)}</b></div><div class="pct-track"><div class="pct-fill" style="width:${Math.max(2, selected[metric.pct] ?? 0)}%"></div></div></div>`
          )
          .join("")}</div>
      </div>
      <p class="dossier-note">雷达与外圈数字是赛事内百分位（0–100，越高代表该项越强/越极端）。PPDA 只含抢断、拦截、犯规，不含压迫事件；xG 失球已做反向处理。</p>`;
  }
  function radarSVG(metrics) {
    const size = 300;
    const cx = 150;
    const cy = 148;
    const R = 78;
    const n = metrics.length;
    const angle = (index) => -Math.PI / 2 + (index * 2 * Math.PI) / n;
    const pt = (index, radius) => [cx + Math.cos(angle(index)) * radius, cy + Math.sin(angle(index)) * radius];
    let s = `<svg viewBox="0 0 ${size} ${size}" class="radar-svg" role="img" aria-label="球队百分位雷达图">`;
    for (let level = 1; level <= 4; level++) {
      const pts = metrics.map((_, index) => pt(index, (R * level) / 4).map((v) => v.toFixed(1)).join(",")).join(" ");
      s += `<polygon points="${pts}" fill="${level === 4 ? "rgba(24,77,56,.04)" : "none"}" stroke="rgba(23,34,28,.13)" stroke-width="1"/>`;
    }
    metrics.forEach((_, index) => {
      const [x2, y2] = pt(index, R);
      s += `<line x1="${cx}" y1="${cy}" x2="${x2}" y2="${y2}" stroke="rgba(23,34,28,.11)" stroke-width="1"/>`;
    });
    const poly = metrics.map((metric, index) => pt(index, (R * Math.max(0, Math.min(100, metric.pct ?? 0))) / 100).map((v) => v.toFixed(1)).join(",")).join(" ");
    s += `<polygon points="${poly}" fill="rgba(197,82,44,.2)" stroke="#c5522c" stroke-width="2"/>`;
    metrics.forEach((metric, index) => {
      const [x2, y2] = pt(index, (R * Math.max(0, Math.min(100, metric.pct ?? 0))) / 100);
      s += `<circle cx="${x2}" cy="${y2}" r="3" fill="#c5522c" stroke="#fffdf8" stroke-width="1.4"/>`;
      const [lx, ly] = pt(index, R + 16);
      const anchor = Math.abs(lx - cx) < 12 ? "middle" : lx > cx ? "start" : "end";
      s += `<text x="${lx}" y="${ly + 3}" text-anchor="${anchor}" font-size="10.5" fill="#34443a" font-weight="600">${esc(metric.label)}</text>`;
    });
    s += `</svg>`;
    return s;
  }

  function modelTable(model) {
    const cv = model.cv;
    const rows = [
      ["逻辑回归 · 距离+角度", cv.logistic.base],
      ["逻辑回归 + 射门情境", cv.logistic.context],
      ["逻辑回归 + 情境 + 360", cv.logistic.full_360, true],
      ["GBDT + 360（对照）", cv.hgb.full_360],
      ["StatsBomb xG（参考）", cv.statsbomb_xg],
    ];
    return `<table class="model-table"><thead><tr><th>模型（5 折 OOF）</th><th class="num">Log loss</th><th class="num">Brier</th><th class="num">AUC</th><th class="num">ECE</th></tr></thead><tbody>${rows
      .map(([name, metric, highlight]) => `<tr class="${highlight ? "hl" : ""}"><td>${esc(name)}</td><td class="num">${num(metric.log_loss, 4)}</td><td class="num">${num(metric.brier, 4)}</td><td class="num">${num(metric.auc, 3)}</td><td class="num">${num(metric.ece, 4)}</td></tr>`)
      .join("")}</tbody></table>`;
  }
  function loglossBarsSVG(model) {
    const items = [
      ["距离+角度", model.cv.logistic.base.log_loss, "#8a958e"],
      ["+ 射门情境", model.cv.logistic.context.log_loss, "#2f7d83"],
      ["+ 360° 站位", model.cv.logistic.full_360.log_loss, "#c5522c"],
      ["StatsBomb xG", model.cv.statsbomb_xg.log_loss, "#ae8737"],
    ];
    const W = 640;
    const rowH = 42;
    const T = 22;
    const L = 108;
    const R = 70;
    const H = T + items.length * rowH + 20;
    const x0 = 0.24;
    const x1 = 0.29;
    const x = (value) => L + ((value - x0) / (x1 - x0)) * (W - L - R);
    let s = `<svg viewBox="0 0 ${W} ${H}" class="model-chart" role="img" aria-label="Log loss 对比">`;
    for (let i = 0; i <= 5; i++) {
      const value = x0 + ((x1 - x0) * i) / 5;
      s += `<line x1="${x(value)}" x2="${x(value)}" y1="${T - 6}" y2="${H - 18}" class="grid-line"/><text x="${x(value)}" y="${H - 4}" text-anchor="middle" class="axis-text">${num(value, 2)}</text>`;
    }
    items.forEach(([name, value, color], index) => {
      const yy = T + index * rowH + 12;
      s += `<text x="${L - 10}" y="${yy + 4}" text-anchor="end" font-size="11.5" fill="#17221c" font-weight="${name.includes("360") ? 700 : 500}">${esc(name)}</text>`;
      s += `<rect x="${x(x0)}" y="${yy - 8}" width="${Math.max(2, x(value) - x(x0))}" height="16" rx="2" fill="${color}" opacity="${index === 2 ? 0.95 : 0.72}"/>`;
      s += `<text x="${x(value) + 7}" y="${yy + 4}" font-size="11.5" font-weight="700" fill="${color}">${num(value, 4)}</text>`;
    });
    s += `</svg>`;
    return s;
  }
  function deltaSVG(delta) {
    const W = 560;
    const H = 120;
    const L = 26;
    const R = 26;
    const y = 62;
    const lo = -0.02;
    const hi = 0.004;
    const x = (value) => L + ((value - lo) / (hi - lo)) * (W - L - R);
    let s = `<svg viewBox="0 0 ${W} ${H}" class="model-chart" role="img" aria-label="360 增量置信区间">`;
    s += `<line x1="${x(lo)}" x2="${x(hi)}" y1="${y}" y2="${y}" stroke="rgba(23,34,28,.25)"/>`;
    for (let i = 0; i <= 6; i++) {
      const value = lo + ((hi - lo) * i) / 6;
      s += `<line x1="${x(value)}" x2="${x(value)}" y1="${y - 5}" y2="${y + 5}" stroke="rgba(23,34,28,.25)"/><text x="${x(value)}" y="${y + 24}" text-anchor="middle" font-size="10" fill="#697268">${num(value, 3)}</text>`;
    }
    s += `<line x1="${x(0)}" x2="${x(0)}" y1="${y - 26}" y2="${y + 26}" stroke="#ae8737" stroke-dasharray="3 4"/>`;
    s += `<line x1="${x(delta.ci_low)}" x2="${x(delta.ci_high)}" y1="${y}" y2="${y}" stroke="#d58b68" stroke-width="4" stroke-linecap="round"/>`;
    s += `<circle cx="${x(delta.delta)}" cy="${y}" r="7" fill="#c5522c" stroke="#fff4ec" stroke-width="2"/>`;
    s += `<text x="${x(delta.delta)}" y="${y - 16}" text-anchor="middle" font-size="12" font-weight="700" fill="#c5522c">Δ ${num(delta.delta, 4)}</text>`;
    s += `<text x="${x(0)}" y="${y - 34}" text-anchor="middle" font-size="10" fill="#697268">0（无差异）</text>`;
    s += `<text x="${W / 2}" y="16" text-anchor="middle" font-size="10.5" fill="#697268">按比赛配对 bootstrap 95% CI · 负值 = 360° 模型更好</text>`;
    s += `</svg>`;
    return s;
  }
  function calibrationSVG(model) {
    const groups = {};
    (model.calibration || []).forEach((row) => {
      (groups[row.model] = groups[row.model] || []).push(row);
    });
    const colors = { "Logistic · 360": "#c5522c", "GBDT · 360": "#2f7d83", "StatsBomb xG": "#ae8737" };
    const W = 560;
    const H = 390;
    const L = 52;
    const R = 20;
    const T = 18;
    const B = 48;
    const maxV = 0.7;
    const x = (value) => L + (value / maxV) * (W - L - R);
    const y = (value) => T + (1 - value / maxV) * (H - T - B);
    let s = `<svg viewBox="0 0 ${W} ${H}" class="model-chart" role="img" aria-label="校准曲线">`;
    for (let i = 0; i <= 5; i++) {
      const value = (maxV * i) / 5;
      s += `<line x1="${x(value)}" x2="${x(value)}" y1="${T}" y2="${H - B}" class="grid-line"/><text x="${x(value)}" y="${H - B + 18}" text-anchor="middle" class="axis-text">${num(value, 1)}</text>`;
      s += `<line x1="${L}" x2="${W - R}" y1="${y(value)}" y2="${y(value)}" class="grid-line"/><text x="${L - 8}" y="${y(value) + 3}" text-anchor="end" class="axis-text">${num(value, 1)}</text>`;
    }
    s += `<line x1="${L}" x2="${W - R}" y1="${H - B}" y2="${H - B}" class="axis-line"/><line x1="${L}" x2="${L}" y1="${T}" y2="${H - B}" class="axis-line"/>`;
    s += `<line x1="${x(0)}" y1="${y(0)}" x2="${x(maxV)}" y2="${y(maxV)}" stroke="rgba(23,34,28,.35)" stroke-dasharray="5 5"/>`;
    s += `<text x="${(L + W - R) / 2}" y="${H - 8}" text-anchor="middle" class="axis-title">预测进球概率</text>`;
    s += `<text x="16" y="${(T + H - B) / 2}" text-anchor="middle" class="axis-title" transform="rotate(-90 16 ${(T + H - B) / 2})">实际进球率</text>`;
    Object.entries(groups).forEach(([name, rows]) => {
      const sorted = [...rows].sort((a, b) => a.pred - b.pred);
      const color = colors[name] || "#17221c";
      s += `<path d="${sorted.map((row, index) => `${index ? "L" : "M"} ${x(row.pred).toFixed(1)} ${y(row.obs).toFixed(1)}`).join(" ")}" fill="none" stroke="${color}" stroke-width="2.2" stroke-linejoin="round"/>`;
      sorted.forEach((row) => {
        s += `<circle cx="${x(row.pred)}" cy="${y(row.obs)}" r="3.6" fill="${color}" stroke="#fffdf8" stroke-width="1.2" data-tip="${esc(name)}<br>预测 ${num(row.pred, 3)} · 实际 ${num(row.obs, 3)} · n=${row.n}"/>`;
      });
    });
    s += `</svg>`;
    return s;
  }
  function effectsSVG(model) {
    const rows = (model.effects_full || []).filter((row) => ["per_1sd", "flag_vs_not"].includes(row.kind)).sort((a, b) => Math.abs(b.coef) - Math.abs(a.coef)).slice(0, 8);
    const W = 640;
    const rowH = 38;
    const T = 22;
    const L = 236;
    const R = 70;
    const H = T + rows.length * rowH + 16;
    const lo = 0.55;
    const hi = 1.8;
    const x = (value) => L + ((value - lo) / (hi - lo)) * (W - L - R);
    let s = `<svg viewBox="0 0 ${W} ${H}" class="model-chart" role="img" aria-label="赔率比">`;
    for (let i = 0; i <= 5; i++) {
      const value = lo + ((hi - lo) * i) / 5;
      s += `<line x1="${x(value)}" x2="${x(value)}" y1="${T - 8}" y2="${H - 18}" class="grid-line"/><text x="${x(value)}" y="${H - 4}" text-anchor="middle" class="axis-text">${num(value, 2)}</text>`;
    }
    s += `<line x1="${x(1)}" x2="${x(1)}" y1="${T - 8}" y2="${H - 18}" stroke="rgba(23,34,28,.38)" stroke-dasharray="4 4"/>`;
    rows.forEach((row, index) => {
      const yy = T + index * rowH + 12;
      const color = row.or > 1 ? "#c5522c" : "#2f7d83";
      const xr = x(Math.max(lo, Math.min(hi, row.or)));
      s += `<text x="${L - 10}" y="${yy + 4}" text-anchor="end" font-size="11" fill="#17221c">${esc(row.label)}</text>`;
      s += `<line x1="${x(1)}" x2="${xr}" y1="${yy}" y2="${yy}" stroke="${color}" stroke-width="2.5" stroke-linecap="round" opacity="0.65"/>`;
      s += `<circle cx="${xr}" cy="${yy}" r="5" fill="${color}" stroke="#fffdf8" stroke-width="1.5" data-tip="${esc(row.label)}<br>OR ${num(row.or, 2)}（${row.or > 1 ? "提高" : "降低"}进球概率）"/>`;
      s += `<text x="${row.or > 1 ? xr + 10 : xr - 9}" y="${yy + 4}" text-anchor="${row.or > 1 ? "start" : "end"}" font-size="11" font-weight="700" fill="${color}">×${num(row.or, 2)}</text>`;
    });
    s += `</svg>`;
    return s;
  }
  function sliceForestSVG(slices) {
    if (!slices || !slices.length) return "";
    const W = 700;
    const rowH = 30;
    const T = 26;
    const L = 190;
    const R = 70;
    const H = T + slices.length * rowH + 22;
    const vals = slices.flatMap((row) => [row.delta_log_loss.ci_low, row.delta_log_loss.ci_high, 0]);
    const lo = Math.min(-0.02, Math.floor(Math.min(...vals) * 100) / 100 - 0.005);
    const hi = Math.max(0.01, Math.ceil(Math.max(...vals) * 100) / 100 + 0.005);
    const x = (value) => L + ((value - lo) / (hi - lo)) * (W - L - R);
    let s = `<svg viewBox="0 0 ${W} ${H}" class="model-chart slice-forest" role="img" aria-label="360 分场景 Log loss 增量森林图">`;
    for (let i = 0; i <= 5; i++) {
      const value = lo + ((hi - lo) * i) / 5;
      s += `<line x1="${x(value)}" x2="${x(value)}" y1="${T - 6}" y2="${H - 22}" class="grid-line"/>`;
      s += `<text x="${x(value)}" y="${H - 7}" text-anchor="middle" class="axis-text">${num(value, 3)}</text>`;
    }
    s += `<line x1="${x(0)}" x2="${x(0)}" y1="${T - 6}" y2="${H - 22}" stroke="#ae8737" stroke-dasharray="3 4"/>`;
    slices.forEach((row, index) => {
      const yy = T + index * rowH + 14;
      const d = row.delta_log_loss;
      const crosses = d.ci_low <= 0 && d.ci_high >= 0;
      const color = crosses ? "#6c7a72" : d.delta < 0 ? "#1d7479" : "#d44f2c";
      const label = `${row.dimension_label} · ${row.slice}`;
      const tipHtml = `${esc(label)}<br>n=${row.n}，进球 ${row.goals}<br>Δ log loss ${num(d.delta, 4)} [${num(d.ci_low, 4)}, ${num(d.ci_high, 4)}]<br>Δ Brier ${num(row.delta_brier.delta, 4)} [${num(row.delta_brier.ci_low, 4)}, ${num(row.delta_brier.ci_high, 4)}]`;
      s += `<text x="${L - 10}" y="${yy + 4}" text-anchor="end" font-size="11" fill="#17221c">${esc(label)}</text>`;
      s += `<line x1="${x(d.ci_low)}" x2="${x(d.ci_high)}" y1="${yy}" y2="${yy}" stroke="${color}" stroke-width="3" stroke-linecap="round" opacity="0.72" data-tip="${esc(tipHtml)}"/>`;
      s += `<circle cx="${x(d.delta)}" cy="${yy}" r="4.5" fill="${color}" stroke="#fff" stroke-width="1.2" data-tip="${esc(tipHtml)}"/>`;
      s += `<text x="${W - R + 6}" y="${yy + 4}" font-size="10.5" font-weight="600" fill="${color}">${num(d.delta, 4)}</text>`;
    });
    s += `<text x="${(L + W - R) / 2}" y="14" text-anchor="middle" font-size="10.5" fill="#5e6b63">按比赛配对 bootstrap 95% CI · 负值 = 加入 360° 后 Log loss 更低</text>`;
    s += `</svg>`;
    return s;
  }

  function renderSliceAndComparePanels(model) {
    const slices = model.slice_diagnostics || [];
    const compRows = model.model_comparison || [];
    if (!slices.length && !compRows.length) return "";
    const sliceTableRows = slices
      .map((row) => {
        const ll = row.delta_log_loss;
        const br = row.delta_brier;
        const llCross = ll.ci_low <= 0 && ll.ci_high >= 0;
        const brCross = br.ci_low <= 0 && br.ci_high >= 0;
        return `<tr>
          <td>${esc(row.dimension_label)} · <b>${esc(row.slice)}</b></td>
          <td class="num">${row.n}</td>
          <td class="num">${row.goals}</td>
          <td class="num ${llCross ? "" : ll.delta < 0 ? "ok" : "bad"}">${num(ll.delta, 4)} <small>[${num(ll.ci_low, 4)}, ${num(ll.ci_high, 4)}]</small></td>
          <td class="num ${brCross ? "" : br.delta < 0 ? "ok" : "bad"}">${num(br.delta, 4)} <small>[${num(br.ci_low, 4)}, ${num(br.ci_high, 4)}]</small></td>
          <td>${llCross && brCross ? "区间均跨 0" : !llCross && brCross ? "仅 LL 排除 0" : !llCross && !brCross ? "LL 与 Brier 均排除 0" : "仅 Brier 排除 0"}</td>
        </tr>`;
      })
      .join("");
    const compTableRows = compRows
      .map((row) => {
        const d = row.delta_ll_vs_context;
        return `<tr class="${row.is_baseline ? "hl" : ""}">
          <td>${esc(row.label)}${row.is_baseline ? "（主基线）" : ""}</td>
          <td class="num">${num(row.log_loss, 4)}</td>
          <td class="num">${num(row.brier, 4)}</td>
          <td class="num">${num(row.auc, 3)}</td>
          <td class="num">${num(row.ece, 4)}</td>
          <td class="num">${num(row.calibration_slope, 3)}</td>
          <td class="num">${num(d.delta, 4)} <small>[${num(d.ci_low, 4)}, ${num(d.ci_high, 4)}]</small></td>
        </tr>`;
      })
      .join("");
    return `
      ${slices.length ? `<section class="model-panel method-panel">
        <div class="panel-head"><h2>360° 分场景切片诊断</h2><span>回应“Brier CI 跨 0”：增益集中在哪些射门？</span></div>
        <div class="panel-body">
          <div class="chart-scroll">${sliceForestSVG(slices)}</div>
          <div class="table-scroll" style="margin-top:12px"><table class="model-table">
            <thead><tr><th>场景切片</th><th class="num">射门</th><th class="num">进球</th><th class="num">Δ Log loss (95% CI)</th><th class="num">Δ Brier (95% CI)</th><th>证据状态</th></tr></thead>
            <tbody>${sliceTableRows}</tbody>
          </table></div>
          <p class="dossier-note">各切片样本量小于全量，置信区间更宽；负值代表 360° 优于情境模型，浅灰点表示 95% CI 跨 0。该诊断用于识别信息来源与样本局限，不是事后挑选显著子集。</p>
        </div>
      </section>` : ""}
      ${compRows.length ? `<section class="model-panel method-panel">
        <div class="panel-head"><h2>正则化与校准树模型对照</h2><span>同一套 5 折按比赛分组切分</span></div>
        <div class="panel-body">
          <div class="table-scroll"><table class="model-table">
            <thead><tr><th>候选模型</th><th class="num">Log loss</th><th class="num">Brier</th><th class="num">AUC</th><th class="num">ECE</th><th class="num">校准斜率</th><th class="num">Δ LL vs 情境 (95% CI)</th></tr></thead>
            <tbody>${compTableRows}</tbody>
          </table></div>
          <p class="dossier-note">即使对 GBDT 加强正则并做 Sigmoid 校准，其在 2,734 次射门 / 250 球样本上的 CV 表现仍对照于逻辑回归（C=1.0 保留为主基线口径）。</p>
        </div>
      </section>` : ""}`;
  }

  function renderModelView() {
    const model = state.model;
    const delta = model.deltas.full_360_vs_context;
    const cv = model.cv;
    const sb = cv.statsbomb_xg;
    const hgb = cv.hgb.full_360;
    const external = model.external_tournament;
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
    const ablationRows = [...model.ablation]
      .sort((a, b) => a.log_loss - b.log_loss)
      .map(
        (row) =>
          `<tr class="${row.spec === "full_360" ? "hl" : ""}"><td>${esc(abName[row.spec] || row.spec)}</td><td class="num">${num(row.log_loss, 4)}</td><td class="num">${num(row.brier, 4)}</td><td class="num">${num(row.auc, 3)}</td></tr>`
      )
      .join("");
    const brierDelta = delta.brier;
    const brierCross = brierDelta.ci_low < 0 && brierDelta.ci_high > 0;
    $("#modelContent").innerHTML = `
      <div class="research-head">
        <div class="kicker">预测研究：StatsBomb 360°</div>
        <h1>360° 防守站位，增加了多少 xG 信息？</h1>
        <p>在距离、角度与射门情境之外，加入射门锥内防守者、最近防守人和门将位置，是否改善进球概率预测？这是条件预测增量，不是“站位导致进球”的因果效应。</p>
      </div>
      <div class="evidence-banner">
        <div class="evidence-cell"><b>Δ log loss ${num(delta.log_loss.delta, 4)}</b><span>95% CI [${num(delta.log_loss.ci_low, 4)}, ${num(delta.log_loss.ci_high, 4)}]</span><small>相对射门情境模型；区间不跨 0。</small></div>
        <div class="evidence-cell"><b>AUC ${num(cv.logistic.context.auc, 3)} → ${num(cv.logistic.full_360.auc, 3)}</b><span>5 折按比赛分组交叉验证</span><small>2,734 次非点球射门，250 粒进球。</small></div>
        <div class="evidence-cell"><b>Brier Δ ${num(brierDelta.delta, 4)}</b><span>95% CI [${num(brierDelta.ci_low, 4)}, ${num(brierDelta.ci_high, 4)}]</span><small>${brierCross ? "区间跨 0：证据较弱，需与 log loss 一起看。" : "区间不跨 0。"}</small></div>
      </div>
      <div class="model-grid">
        <section class="model-panel">
          <div class="panel-head"><h2>三档模型</h2><span>5 折 OOF，越低越好</span></div>
          <div class="panel-body">${modelTable(model)}<div class="chart-scroll" style="margin-top:10px">${loglossBarsSVG(model)}</div><p class="dossier-note">GBDT 在本样本上比逻辑回归更差（log loss ${num(hgb.log_loss, 4)}），因此主模型采用逻辑回归。StatsBomb xG 是专有模型、在同一批射门上直接评估，只作行业标尺，不声称超越。</p></div>
        </section>
        <section class="model-panel">
          <div class="panel-head"><h2>360° 增量</h2><span>按比赛配对 bootstrap</span></div>
          <div class="panel-body"><div class="chart-scroll">${deltaSVG(delta.log_loss)}</div><p class="dossier-note">负值 = 加入 360° 后损失更低。点估计 ${num(delta.log_loss.delta, 4)}，95% CI [${num(delta.log_loss.ci_low, 4)}, ${num(delta.log_loss.ci_high, 4)}]；Brier 改善为 ${num(brierDelta.delta, 4)}，其区间 ${brierCross ? "跨 0" : "不跨 0"}。</p></div>
        </section>
        <section class="model-panel">
          <div class="panel-head"><h2>校准曲线</h2><span>10 个分位箱，虚线为完美校准</span></div>
          <div class="panel-body"><div class="chart-scroll">${calibrationSVG(model)}</div><div class="legend" style="padding:0;margin-top:6px"><span><i style="background:#c5522c"></i>Logistic · 360</span><span><i style="background:#2f7d83"></i>GBDT · 360</span><span><i style="background:#ae8737"></i>StatsBomb xG</span></div></div>
        </section>
        <section class="model-panel">
          <div class="panel-head"><h2>360° 消融</h2><span>哪组特征带来增益</span></div>
          <div class="panel-body"><table class="model-table"><thead><tr><th>规格</th><th class="num">Log loss</th><th class="num">Brier</th><th class="num">AUC</th></tr></thead><tbody>${ablationRows}</tbody></table><p class="dossier-note">单组特征中，门将位置带来的增益最明显；合在一起比任何单一组更好，说明“谁在挡、门将站哪”是互补信息。</p></div>
        </section>
      </div>
      <div class="model-grid">
        <section class="model-panel">
          <div class="panel-head"><h2>哪些因素改变进球赔率</h2><span>逻辑回归 OR，条件相关，不是因果</span></div>
          <div class="panel-body"><div class="chart-scroll">${effectsSVG(model)}</div><p class="dossier-note">OR &gt; 1 表示提高进球赔率；360 变量与射门结果在同时点测量，不能把“门将离门线更远”解释成出击导致丢球。</p></div>
        </section>
        <section class="model-panel">
          <div class="panel-head"><h2>跨赛事外部验证</h2><span>一个赛事训练 → 另一个赛事测试</span></div>
          <div class="panel-body"><div class="table-scroll"><table class="model-table"><thead><tr><th>训练 → 测试</th><th class="num">基线</th><th class="num">+情境</th><th class="num">+360°</th><th class="num">StatsBomb</th></tr></thead><tbody>
            <tr><td>欧洲杯 → 世界杯</td><td class="num">${num(external.train_euro2024_test_wc2022.base.log_loss, 4)}</td><td class="num">${num(external.train_euro2024_test_wc2022.context.log_loss, 4)}</td><td class="num">${num(external.train_euro2024_test_wc2022.full_360.log_loss, 4)}</td><td class="num">${num(external.train_euro2024_test_wc2022.statsbomb_xg.log_loss, 4)}</td></tr>
            <tr><td>世界杯 → 欧洲杯</td><td class="num">${num(external.train_wc2022_test_euro2024.base.log_loss, 4)}</td><td class="num">${num(external.train_wc2022_test_euro2024.context.log_loss, 4)}</td><td class="num">${num(external.train_wc2022_test_euro2024.full_360.log_loss, 4)}</td><td class="num">${num(external.train_wc2022_test_euro2024.statsbomb_xg.log_loss, 4)}</td></tr>
          </tbody></table></div><p class="dossier-note">两个方向都呈现“基线 &gt; +情境 &gt; +360°”的排序；跨赛事后与 StatsBomb xG 的差距会扩大，这正是外部验证要暴露的泛化成本。</p></div>
        </section>
      </div>
      ${renderSliceAndComparePanels(model)}
      <section class="model-panel method-panel">
        <div class="panel-head"><h2>方法与解释边界</h2><span>读数字前先读这里</span></div>
        <div class="panel-body"><ul>
          <li><b>样本：</b>欧洲杯 2024 + 世界杯 2022，共 115 场、2,769 次射门；建模排除点球与点球大战，使用 ${num(model.sample.shots_model, 0)} 次非点球射门、${model.sample.goals} 粒进球。</li>
          <li><b>验证：</b>StratifiedGroupKFold 按 match_id 分组 5 折，避免同场射门泄漏；另做两个方向的跨赛事外部验证；模型差值与球员/球队汇总都按比赛重采样 2,000 次。</li>
          <li><b>坐标与特征：</b>StatsBomb 事件坐标在持球方进攻方向下归一化；360° 特征包括射门锥内防守者数、最近防守者距离、5 码内防守者数、门将离门中心与门线距离。</li>
          <li><b>不是因果：</b>360° 变量与射门结果在同时点测量，门将位置、防守者位置都可能由同一进攻过程决定；所有系数仅作条件相关。</li>
          <li><b>范围：</b>两届国家队大赛、每项赛事内的百分位与分钟口径；不能自动外推到俱乐部、联赛或其他赛季。</li>
        </ul></div>
      </section>`;
  }

  function renderDataView() {
    const dq = state.dq;
    const checks = dq.checks || [];
    const okCount = checks.filter((check) => check.ok).length;
    $("#dataContent").innerHTML = `
      <div class="research-head">
        <div class="kicker">数据工程</div>
        <h1>每个数字都能回到事件与对账</h1>
        <p>115 场比赛、422,561 条事件、2,769 次射门；非点球射门 100% 带 360° 帧。数据质量检查与 DuckDB SQL 查询随页面一起交付。</p>
      </div>
      <div class="dq-summary">
        <div><b>${okCount} / ${checks.length}</b><span>数据质量检查通过</span></div>
        <div><b>${state.meta.stats.matches}</b><span>场比赛</span></div>
        <div><b>${int(state.meta.stats.shots)}</b><span>次射门</span></div>
        <div><b>${int(state.meta.stats.players)}</b><span>名有出场时间球员</span></div>
      </div>
      <div class="dq-grid">
        <section class="model-panel">
          <div class="panel-head"><h2>数据质量对账</h2><span>${checks.length} 项检查</span></div>
          <div class="panel-body" style="overflow-x:auto"><table class="dq-table"><thead><tr><th>检查项</th><th>当前值</th><th>期望 / 备注</th><th>结果</th></tr></thead><tbody>${checks
            .map(
              (check) =>
                `<tr><td>${esc(check.item)}</td><td>${esc(check.value)}</td><td>${esc(check.expect)}</td><td class="${check.ok ? "ok" : "bad"}">${check.ok ? "PASS" : "FAIL"}</td></tr>`
            )
            .join("")}</tbody></table></div>
        </section>
        <section class="model-panel">
          <div class="panel-head"><h2>指标与 SQL</h2><span>${dq.sql?.queryCount || 0} 条业务查询</span></div>
          <div class="panel-body">
            ${(dq.metrics || [])
              .map((metric) => `<div class="metric-def"><b>${esc(metric.name)}</b><span>${esc(metric.definition)}</span></div>`)
              .join("")}
            <div class="sql-tags">${(dq.sql?.names || []).map((name) => `<span class="sql-tag">${esc(name)}</span>`).join("")}</div>
            <p class="dossier-note">分层：<code>sql/01_staging.sql → 02_marts.sql → 03_queries.sql</code>。逐场对账明细在 <code>reports/data_quality.md</code>，分析报告在 <code>reports/analysis_report.md</code>。</p>
          </div>
        </section>
      </div>`;
  }

  function printSheet(inner, title) {
    const holder = document.createElement("div");
    const today = new Date().toISOString().slice(0, 10);
    holder.innerHTML = `<div class="print-head"><div class="print-brand">GoalScope · 比赛与球探研究台</div><div class="print-sub">${esc(title)} · StatsBomb Open Data · ${today}</div></div>${inner}<div class="print-foot">GoalScope 自动生成 · 完整口径、限制与模型证据见 https://qq3505671095-coder.github.io/goalscope/</div>`;
    holder.querySelectorAll(".no-print, .compare-box, button").forEach((node) => node.remove());
    $("#printArea").innerHTML = holder.innerHTML;
    window.print();
  }
  function printCurrent(kind) {
    if (kind === "match") {
      const data = state.matchShots[String(state.matchId)];
      const info = state.matches.find((match) => match.id === Number(state.matchId));
      printSheet(
        `<div class="print-card">${$("#matchHero").innerHTML}</div><div class="print-card">${$("#matchBrief").innerHTML}</div><div class="print-card">${$("#matchFacts").innerHTML}</div><div class="print-card"><h3>累计 xG 走势</h3>${$("#matchRace").innerHTML}</div>`,
        `比赛简报 · ${data?.hc || ""} ${info?.hs ?? ""}–${info?.as ?? ""} ${data?.ac || ""}`
      );
    } else if (kind === "player") {
      printSheet($("#playerDossier").innerHTML, "球员球探报告");
    }
  }

  function showView(view, updateHash = true) {
    if (!VALID_VIEWS.includes(view)) return;
    state.view = view;
    $$(".nav-tab").forEach((button) => button.classList.toggle("active", button.dataset.view === view));
    $$(".view").forEach((panel) => {
      const active = panel.dataset.viewPanel === view;
      panel.hidden = !active;
      panel.classList.toggle("active", active);
    });
    if (updateHash) syncHash();
    if (view === "matches") renderMatchView();
    if (view === "players") { renderWatchlistBar(); renderPlayerList(); }
    if (view === "teams") renderTeamsView();
    if (view === "model") renderModelView();
    if (view === "data") renderDataView();
  }

  function attachEvents() {
    $$(".nav-tab").forEach((button) => button.addEventListener("click", () => showView(button.dataset.view)));
    $$("[data-view-link]").forEach((link) =>
      link.addEventListener("click", (event) => {
        event.preventDefault();
        showView(link.dataset.viewLink);
      })
    );
    $("#matchCompTabs").addEventListener("click", (event) => {
      const button = event.target.closest("[data-match-comp]");
      if (button) setMatchComp(button.dataset.matchComp);
    });
    $("#matchSearch").addEventListener(
      "input",
      debounce((event) => {
        state.matchQuery = event.target.value;
        renderMatchList();
      })
    );
    $("#matchList").addEventListener("click", (event) => {
      const button = event.target.closest("[data-match-id]");
      if (button) { setMatch(button.dataset.matchId); syncHash(); }
    });
    $("#mobileComp").addEventListener("change", (event) => { setMatchComp(event.target.value); syncHash(); });
    $("#mobileMatch").addEventListener("change", (event) => { setMatch(event.target.value); syncHash(); });
    $("#shotFilters").addEventListener("click", (event) => {
      const button = event.target.closest("[data-shot-filter]");
      if (!button) return;
      state.shotFilter = button.dataset.shotFilter;
      renderMatchVisuals();
    });

    $("#playerSearch").addEventListener(
      "input",
      debounce((event) => {
        state.playerQuery = event.target.value;
        state.playerPage = 1;
        renderPlayerList();
      })
    );
    $("#playerComp").addEventListener("change", (event) => setPlayerComp(event.target.value));
    $("#playerTeam").addEventListener("change", (event) => {
      state.playerTeam = event.target.value;
      state.playerPage = 1;
      state.playerId = null;
      state.compareId = null;
      renderPlayerList();
    });
    $("#playerPos").addEventListener("change", (event) => {
      state.playerPos = event.target.value;
      state.playerPage = 1;
      state.playerId = null;
      state.compareId = null;
      renderPlayerList();
    });
    $("#playerSort").addEventListener("change", (event) => {
      state.playerSort = event.target.value;
      state.playerPage = 1;
      renderPlayerList();
    });
    $("#minMinToggle").addEventListener("change", (event) => {
      state.minMinutes = event.target.checked;
      state.playerPage = 1;
      state.playerId = null;
      state.compareId = null;
      renderPlayerList();
    });
    $("#playerTable").addEventListener("click", (event) => {
      const row = event.target.closest("tr[data-player-id]");
      if (!row) return;
      state.playerId = row.dataset.playerId;
      state.compareId = null;
      renderPlayerList();
      syncHash();
      if (window.matchMedia("(max-width: 1180px)").matches) {
        $("#playerDossier").scrollIntoView({ block: "start", behavior: "smooth" });
      }
    });
    $("#playerPager").addEventListener("click", (event) => {
      const button = event.target.closest("[data-player-page]");
      if (!button) return;
      state.playerPage += button.dataset.playerPage === "next" ? 1 : -1;
      state.playerPage = Math.max(1, state.playerPage);
      renderPlayerList();
    });
    $("#playerDossier").addEventListener("click", (event) => {
      const watchBtn = event.target.closest("[data-watch-toggle]");
      if (watchBtn) {
        const player = state.players.find((item) => item.id === watchBtn.dataset.watchToggle);
        toggleWatch(player);
        return;
      }
      const chip = event.target.closest("[data-similar]");
      if (!chip) return;
      state.playerId = chip.dataset.similar;
      state.compareId = null;
      renderPlayerList();
      syncHash();
      if (window.matchMedia("(max-width: 1180px)").matches) {
        $("#playerDossier").scrollIntoView({ block: "start", behavior: "smooth" });
      }
    });
    $("#playerDossier").addEventListener("input", (event) => {
      if (event.target.id !== "watchNoteInput") return;
      const entry = state.watchlist.find((item) => item.id === event.target.dataset.watchNote);
      if (entry) { entry.note = event.target.value; saveWatchlist(); }
    });
    $("#playerDossier").addEventListener("change", (event) => {
      if (event.target.id !== "compareSelect") return;
      state.compareId = event.target.value || null;
      renderPlayerDossier();
      syncHash();
    });
    $("#watchlistBar").addEventListener("click", (event) => {
      const jump = event.target.closest("[data-watch-jump]");
      if (jump) {
        const target = state.players.find((item) => item.id === jump.dataset.watchJump);
        if (target) {
          state.playerComp = target.comp;
          state.playerTeam = "ALL";
          state.playerPos = "ALL";
          state.playerQuery = "";
          if (Number(target.min || 0) < 270) state.minMinutes = false;
          state.playerId = target.id;
          state.compareId = null;
          renderPlayerControls();
          renderPlayerList();
          syncHash();
        }
        return;
      }
      const del = event.target.closest("[data-watch-del]");
      if (del) {
        state.watchlist = state.watchlist.filter((item) => item.id !== del.dataset.watchDel);
        saveWatchlist();
        renderWatchlistBar();
        renderPlayerDossier();
        return;
      }
      if (event.target.id === "exportWatchlistBtn") {
        downloadJson(`goalscope_watchlist_${new Date().toISOString().slice(0, 10)}.json`, {
          schema: "goalscope.watchlist.v1",
          exportedAt: new Date().toISOString(),
          items: state.watchlist,
        });
        flashBtn(event.target, "已导出");
        return;
      }
      if (event.target.id === "clearWatchlistBtn") {
        state.watchlist = [];
        saveWatchlist();
        renderWatchlistBar();
        renderPlayerDossier();
      }
    });
    $("#watchlistBar").addEventListener("change", (event) => {
      if (event.target.id !== "importWatchlistInput") return;
      const file = event.target.files?.[0];
      if (!file) return;
      const reader = new FileReader();
      reader.onload = () => {
        try {
          const parsed = JSON.parse(String(reader.result || "{}"));
          const list = Array.isArray(parsed) ? parsed : parsed.items;
          if (!Array.isArray(list)) throw new Error("JSON 格式不正确");
          const validIds = new Set(state.players.map((p) => p.id));
          const map = new Map(state.watchlist.map((item) => [item.id, item]));
          for (const raw of list) {
            if (!raw || !validIds.has(raw.id)) continue;
            const player = state.players.find((p) => p.id === raw.id);
            map.set(raw.id, {
              id: raw.id,
              comp: player.comp,
              name: player.name,
              teamCn: player.teamCn || player.team,
              pos: player.pos || "",
              note: typeof raw.note === "string" ? raw.note.slice(0, 300) : "",
              addedAt: typeof raw.addedAt === "string" ? raw.addedAt : new Date().toISOString().slice(0, 10),
            });
          }
          state.watchlist = Array.from(map.values());
          saveWatchlist();
          renderWatchlistBar();
          renderPlayerDossier();
        } catch (err) {
          alert(`导入失败：${err.message}`);
        } finally {
          event.target.value = "";
        }
      };
      reader.readAsText(file, "utf-8");
    });
    $("#copyPlayerLinkBtn")?.addEventListener("click", (event) => copyShareLink(event.currentTarget, "players"));
    $("#copyTeamLinkBtn")?.addEventListener("click", (event) => copyShareLink(event.currentTarget, "teams"));
    document.addEventListener("click", (event) => {
      if (event.target.id === "copyMatchLinkBtn") copyShareLink(event.target, "matches");
    });

    $("#teamComp").addEventListener("change", (event) => {
      state.teamComp = event.target.value;
      state.team = defaultTeam(state.teamComp);
      renderTeamsView();
      syncHash();
    });
    $("#teamScatter").addEventListener("click", (event) => {
      const node = event.target.closest("[data-team]");
      if (!node) return;
      state.team = node.dataset.team;
      renderTeamsView();
      syncHash();
    });
    $("#teamRank").addEventListener("click", (event) => {
      const node = event.target.closest("[data-team]");
      if (!node) return;
      state.team = node.dataset.team;
      renderTeamsView();
      syncHash();
    });
    document.addEventListener("click", (event) => {
      const button = event.target.closest("[data-print]");
      if (!button) return;
      event.preventDefault();
      printCurrent(button.dataset.print);
    });
    window.addEventListener("hashchange", () => {
      const view = applyHashState();
      showView(view, false);
    });
  }

  async function init() {
    try {
      await loadData();
    } catch (error) {
      console.error(error);
      showError(`需要 HTTP 服务器打开 data/*.json；错误：${error.message}`);
      return;
    }
    state.watchlist = loadWatchlist();
    const euroFinal = defaultMatch("euro2024");
    state.matchComp = "euro2024";
    state.matchId = euroFinal.id;
    state.playerComp = "euro2024";
    state.teamComp = "euro2024";
    state.team = defaultTeam("euro2024");
    const initialView = applyHashState();
    renderMatchCompTabs();
    renderMobileMatchPickers();
    renderMatchList();
    renderMatchView();
    renderWatchlistBar();
    renderPlayerControls();
    renderPlayerList();
    renderTeamControls();
    renderTeamsView();
    renderModelView();
    renderDataView();
    attachEvents();
    showView(initialView, false);
  }

  init();
})();
