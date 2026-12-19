"use strict";

// 项目根目录运行 hzf web serve，或通过 hzf web publish 发布。
// 浏览器读取分城目录、起报和日历数据，展示五城日指标、逐时曲线并导出当前时段的 CSV。

const $ = (id) => document.getElementById(id);
const NS = "http://www.w3.org/2000/svg";
const COLORS = {observations: "#8198b3", pronet: "#236ce3", pronet_15km_noncoupleh: "#8663d6",
  pronet_9km_coupleh: "#04967d", pronet_9km_noncoupleh: "#c74e84", fastforecast: "#e78923"};
const pollutantName = () => state.pollutant === "pm25" ? "PM₂.₅" : "O₃";
const HOUR = 3600000;
const number = (v) => typeof v === "number" && Number.isFinite(v);
const value = (v) => number(v) ? v.toFixed(1) : "—";
const state = {
  catalog: null, payload: null, cycle: null, pollutant: "pm25", range: "168", offset: 0,
  hiddenSeries: new Set(), epoch: 0, busy: false, abort: null, rows: [], cursor: 0,
  station: null, fullRows: [], pinned: null
};
function modelIds() { return Object.keys(state.payload?.models || {}); }
function seriesName(id) {
  if (id === "observations") return "实况观测";
  return state.catalog?.model_names?.[id] || ({pronet: "ProNet 15 km CoupleH", fastforecast: "FastForecast"})[id] || id;
}
const dateFormatter = new Intl.DateTimeFormat("zh-CN", {timeZone: "Asia/Shanghai", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23"});
const fullFormatter = new Intl.DateTimeFormat("zh-CN", {timeZone: "Asia/Shanghai", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23"});
function stamp(v, full = false) { return v && Number.isFinite(new Date(v).getTime()) ? (full ? fullFormatter : dateFormatter).format(new Date(v)) : "—"; }
function element(tag, attrs = {}, content) {
  const el = document.createElement(tag);
  for (const [key, val] of Object.entries(attrs)) el.setAttribute(key, val);
  if (content !== undefined) el.textContent = content;
  return el;
}
function svg(tag, attrs = {}, content) {
  const el = document.createElementNS(NS, tag);
  for (const [key, val] of Object.entries(attrs)) el.setAttribute(key, val);
  if (content !== undefined) el.textContent = content;
  return el;
}
function setText(id, text) { $(id).textContent = text; }
function connection(text, warning = false) {
  $("connection").replaceChildren(element("span", {class: "dot"}), document.createTextNode(text));
  $("connection").classList.toggle("warning", warning);
}
function notice(text) { setText("notice", text); $("notice").hidden = !text; }
function paths(rows, x, y, key) {
  let d = "", previous = false;
  rows.forEach((r, i) => {
    if (number(r[key])) { d += `${previous ? "L" : "M"}${x(i).toFixed(2)},${y(r[key]).toFixed(2)} `; previous = true; }
    else previous = false;
  });
  return d;
}
function spark(id, rows, key) {
  const root = $(id); root.replaceChildren();
  if (rows.length < 2) return;
  const indexed = new Map(rows.map(r => [new Date(r.valid_time).getTime(), r[key]]));
  const start = new Date(rows[0].valid_time).getTime(), end = new Date(rows[rows.length - 1].valid_time).getTime();
  const points = [];
  for (let t = start; t <= end; t += HOUR) points.push({v: indexed.get(t) ?? null});
  const vals = points.map(r => r.v).filter(number);
  if (!vals.length || points.length < 2) return;
  const min = Math.min(...vals), spread = Math.max(1, Math.max(...vals) - min);
  root.append(svg("path", {d: paths(points, i => i / (points.length - 1) * 138 + 1, v => 36 - (v - min) / spread * 30, "v"),
    fill: "none", stroke: "currentColor", "stroke-linecap": "round", "stroke-linejoin": "round", "stroke-width": 2.5}));
}
function renderCities() {
  const {city, cities} = state.catalog;
  const selected = cities.find(item => item.id === city);
  const root = $("cities");
  // 自动刷新时保留按钮和键盘焦点。
  for (const item of cities) {
    let button = [...root.children].find(el => el.dataset.city === item.id);
    if (!button) {
      button = element("button", {"data-city": item.id});
      const icon = svg("svg", {class: "icon", "aria-hidden": "true"});
      icon.append(svg("use", {href: "#pin"}));
      button.append(icon, document.createTextNode(item.name));
      root.append(button);
    }
    button.disabled = !item.available;
    button.title = item.available ? item.name : `${item.name}数据待同步`;
    button.setAttribute("aria-pressed", String(item.id === city));
  }
  $("overview").dataset.city = city;
  setText("city-name", selected.name);
  setText("city-english", city.toUpperCase());
  document.title = `${selected.name} · 城市空气观测与预报`;
}
function renderOverview() {
  const c = state.catalog, obs = c.observations, latest = obs.latest_hourly;
  renderCities();
  setText("observation-time", latest ? `${stamp(latest.valid_time)} 实况` : "暂无观测");
  for (const [field, prefix] of [["pm25", "pm"], ["o3", "o3"]]) {
    const count = latest?.valid_station_count?.[field] ?? 0;
    setText(`${prefix}-value`, value(latest?.[field]));
    setText(`${prefix}-detail`, latest ? `${count} 站有效` : "");
    spark(`${prefix}-spark`, obs.hourly, field);
  }
  setText("station-count", c.station_count);
  renderStations();
}

function renderSeriesControls() {
  const names = ["observations", ...modelIds()];
  for (const legend of document.querySelectorAll(".reference-legend")) {
    legend.replaceChildren(...names.map(name => {
      const button = element("button", {"data-series": name, "aria-pressed": String(!state.hiddenSeries.has(name))});
      const mark = element("i", {class: name === "observations" ? "legend-dot" : `legend-line ${name}`});
      mark.style.setProperty("--series-color", COLORS[name]);
      if (name !== "observations") button.title = `${seriesName(name)} · r${state.payload.models[name].revision}`;
      button.append(mark, document.createTextNode(seriesName(name)));
      return button;
    }));
  }
  $("reference-columns").replaceChildren(...["北京时间", ...names.map(seriesName)].map(label =>
    element("th", {scope: "col"}, label)));
}
function renderCycles() {
  const select = $("cycle");
  select.replaceChildren();
  const cycles = state.catalog.cycles;
  for (const item of cycles) select.append(element("option", {value: item.cycle}, `${stamp(item.init_time, true)} 起报`));
  if (!cycles.length) select.append(element("option", {}, "暂无起报"));
  select.disabled = !cycles.length;
  if (state.cycle) select.value = state.cycle;
  $("previous").disabled = select.selectedIndex >= cycles.length - 1;
  $("next").disabled = select.selectedIndex <= 0;
}
function selectStation(id, reveal = false) {
  state.station = id;
  const station = state.catalog.stations.find(s => s.station_id === id);
  const info = $("station-info");
  info.replaceChildren();
  if (!station) { info.textContent = "没有匹配的站点"; return; }
  const index = state.catalog.stations.indexOf(station);
  const reading = state.catalog.observations.latest_record?.values[state.pollutant][index];
  const pos = `${station.longitude.toFixed(3)}°E  ${station.latitude.toFixed(3)}°N`;
  const label = element("div");
  label.append(element("strong", {}, station.name), element("small", {}, `${id} · ${pos}`));
  info.append(label, element("b", {}, `${pollutantName()}  ${value(reading)}`));
  for (const el of document.querySelectorAll("[data-station]")) {
    const active = el.dataset.station === id;
    el.setAttribute("aria-pressed", String(active));
    if (active && reveal && el.tagName === "BUTTON") {
      const list = $("station-grid");
      list.scrollTop = el.offsetTop - (list.clientHeight - el.offsetHeight) / 2;
    }
  }
}
function plotStations(stations, max) {
  const plot = $("station-plot");
  plot.replaceChildren();
  if (!stations.length) return;
  const xs = stations.map(s => s.longitude), ys = stations.map(s => s.latitude);
  const west = Math.min(...xs), east = Math.max(...xs), south = Math.min(...ys), north = Math.max(...ys);
  const cx = (east + west) / 2, cy = (south + north) / 2;
  const dx = Math.cos(cy * Math.PI / 180);
  const scale = Math.min(406 / Math.max(.001, dx * (east - west)), 228 / Math.max(.001, north - south));
  plot.append(svg("path", {d: "M449 45L455 24L461 45L455 41Z", fill: "#6985a8"}),
    svg("text", {x:455, y:18, "text-anchor":"middle", fill:"#587798", "font-size":12}, "N"));
  for (const s of stations) {
    const x = 240 + (s.longitude - cx) * dx * scale, y = 150 - (s.latitude - cy) * scale;
    const label = `${s.name} · ${pollutantName()} ${value(s.reading)}`;
    const marker = svg("g", {class:"marker", "data-station":s.station_id, transform:`translate(${x} ${y})`,
      role:"button", tabindex:"0", "aria-label":label});
    const r = number(s.reading) ? 5 + Math.sqrt(Math.max(0, s.reading) / max) * 7 : 4;
    marker.append(svg("title", {}, label), svg("circle", {r:16, fill:"transparent"}),
      svg("circle", {class:"ring", r:r+5}), svg("circle", {r, fill:number(s.reading) ? "#2875e2" : "#9aabba",
      "fill-opacity":.8, stroke:"#fff", "stroke-width":2}));
    plot.append(marker);
  }
}
function renderStations() {
  const c = state.catalog;
  if (!c) return;
  const rec = c.observations.latest_record, term = $("station-search").value.trim().toLowerCase();
  const order = $("station-sort").value;
  const stations = c.stations.map((s, i) => ({...s, pm25:rec?.values.pm25[i], o3:rec?.values.o3[i],
    reading:rec?.values[state.pollutant][i]})).filter(s => (s.name + s.station_id).toLowerCase().includes(term));
  stations.sort((a, b) => {
    if (order === "name") return a.name.localeCompare(b.name, "zh-CN");
    if (!number(a.reading) || !number(b.reading)) return Number(number(b.reading)) - Number(number(a.reading));
    return (a.reading - b.reading) * (order === "asc" ? 1 : -1);
  });
  setText("station-time", rec ? stamp(rec.valid_time, true) : "暂无观测");
  setText("station-valid", `${stations.length} 站 · μg/m³`);
  const root = $("station-grid"), fragment = document.createDocumentFragment();
  const max = Math.max(1, ...stations.map(s => s.reading).filter(number));
  for (const station of stations) {
    const button = element("button", {"data-station":station.station_id});
    const label = element("span", {}, station.name);
    label.append(element("small", {}, station.station_id));
    button.append(label);
    for (const field of ["pm25", "o3"]) {
      const measure = element("span", {}, value(station[field]));
      if (field === state.pollutant) {
        measure.className = "rank";
        if (number(station.reading)) measure.style.setProperty("--level", `${100 * station.reading / max}%`);
      }
      button.append(measure);
    }
    fragment.append(button);
  }
  if (!stations.length) fragment.append(element("div", {class:"empty-inline"}, "未找到站点"));
  root.replaceChildren(fragment);
  plotStations(stations, max);
  const current = stations.find(s => s.station_id === state.station) || stations[0];
  selectStation(current?.station_id);
}
function rowsForChart() {
  const p = state.payload;
  if (!p) return [];
  const series = {observations: p.observations?.hourly || []};
  const models = modelIds();
  for (const m of models) series[m] = p.models[m].hourly || [];
  const predictionTimes = models.flatMap(m => series[m].map(r => new Date(r.valid_time).getTime())).filter(Number.isFinite);
  if (!predictionTimes.length) return [];
  const start = Math.min(...predictionTimes), end = Math.max(...predictionTimes);
  const maps = Object.fromEntries(Object.entries(series).map(([name, rows]) => [name, new Map(rows.map(r => [new Date(r.valid_time).getTime(), r]))]));
  const rows = [];
  for (let time = start; time <= end; time += HOUR) {
    const r = {time, counts: {}};
    for (const name of Object.keys(series)) {
      const source = maps[name].get(time);
      r[name] = source?.[state.pollutant] ?? null;
      r.counts[name] = source?.valid_station_count?.[state.pollutant] ?? 0;
    }
    rows.push(r);
  }
  return rows;
}
function renderWindow() {
  const rows = state.fullRows;
  const size = state.range === "all" ? rows.length : Math.min(rows.length, Number(state.range));
  const max = rows.length - size;
  state.offset = Math.max(0, Math.min(state.offset, max));
  state.rows = rows.slice(state.offset, state.offset + size);
  $("timeline").hidden = !max;
  if (max) {
    $("time-pan").max = max;
    $("time-pan").value = state.offset;
    $("time-pan").setAttribute("aria-valuetext", stamp(state.rows[0].time));
    $("time-window").style.left = `${100 * state.offset / rows.length}%`;
    $("timeline").style.setProperty("--window", `${100 * size / rows.length}%`);
  }
  $("export").disabled = !size;
  renderChart();
  if ($("hourly-table").closest("details").open) renderTable();
}
function renderTimeline() {
  const rows = state.fullRows, root = $("overview-plot");
  root.replaceChildren();
  const names = ["observations", ...modelIds()].filter(m => !state.hiddenSeries.has(m));
  const ceiling = Math.max(1, ...rows.flatMap(r => names.map(m => r[m])).filter(number));
  for (const name of names) {
    const d = paths(rows, i => i / Math.max(1, rows.length - 1) * 900, v => 38 - v * 34 / ceiling, name);
    root.append(svg("path", {d, fill:"none", stroke:COLORS[name], "stroke-width":1.5, opacity:.67}));
  }
  renderWindow();
}
let chartGeometry = null;
function renderChart() {
  const root = $("hourly-chart");
  root.replaceChildren();
  $("chart-tooltip").hidden = true;
  const rows = state.rows;
  const names = ["observations", ...modelIds()].filter(m => !state.hiddenSeries.has(m));
  const vals = rows.flatMap(r => names.map(m => r[m])).filter(number);
  $("chart-empty").hidden = Boolean(vals.length);
  setText("chart-empty", !rows.length ? "暂无预报" : !names.length ? "点击图例显示曲线" : "当前时段暂无有效数据");
  setText("hourly-heading", `${pollutantName()} 逐时趋势`);
  setText("hourly-subtitle", rows.length ? `${stamp(rows[0].time)} — ${stamp(rows[rows.length - 1].time)}` : "");
  setText("coverage-note", rows.length ? `${rows.length} 小时 · ${modelIds().length} 个模型` : "");
  const w = Math.max(240, root.clientWidth), h = root.clientHeight || 300;
  const left = w < 500 ? 28 : 38, right = 10, top = 20, bottom = 36;
  root.setAttribute("viewBox", `0 0 ${w} ${h}`);
  root.setAttribute("aria-label", `${pollutantName()} 小时曲线，左右方向键查看数值`);
  const max = Math.max(10, ...vals), step = Math.max(5, Math.ceil(max / 4 / 5) * 5), ceiling = step * 4;
  const x = i => left + i / Math.max(1, rows.length - 1) * (w - left - right);
  const y = v => h - bottom - v / ceiling * (h - bottom - top);
  chartGeometry = {w, h, left, right, x, y, rows};
  const latest = state.catalog?.latest_observation_time ? Date.parse(state.catalog.latest_observation_time) : null;
  if (rows.length > 1 && latest !== null && latest >= rows[0].time && latest < rows[rows.length - 1].time) {
    const i = Math.max(0, Math.min(rows.length - 1, (latest - rows[0].time) / HOUR));
    root.append(svg("rect", {x: x(i), y: top, width: w - right - x(i), height: h - bottom - top, fill: "#f6faff"}));
    root.append(svg("line", {x1: x(i), x2: x(i), y1: top, y2: h - bottom, stroke: "#87a9d5", "stroke-dasharray": "4 4"}));
    if (w - right - x(i) > 78) root.append(svg("text", {x:x(i)+6, y:12, fill:"#577193", "font-size":11}, "预报 →"));
  }
  for (let i = 0; i <= 4; i++) {
    const yy = y(i * step);
    root.append(svg("line", {x1:left, x2:w-right, y1:yy, y2:yy, stroke:"#dfe7f1", "stroke-dasharray":i ? "4 5" : "none"}));
    root.append(svg("text", {x:left-8, y:yy+4, fill:"#687f99", "font-size":11, "text-anchor":"end"}, String(i * step)));
  }
  if (!rows.length) return;
  const spacing = (w - left - right) / Math.max(1, rows.length - 1);
  const tickEvery = [1, 2, 3, 6, 12, 24, 48, 72, 96, 168].find(n => n * spacing >= (n < 24 ? 62 : 53)) || 168;
  const localHour = Math.floor(rows[0].time / HOUR) + 8;
  const firstTick = (tickEvery - localHour % tickEvery) % tickEvery;
  for (let i = firstTick; i < rows.length; i += tickEvery) {
    const midnight = (localHour + i) % 24 === 0;
    if (midnight) root.append(svg("line", {x1:x(i), x2:x(i), y1:top, y2:y(0), stroke:"#e1eaf4"}));
    const label = midnight ? beijingDay(rows[i].time).slice(5).replace("-", "/") : String((localHour+i)%24).padStart(2,"0")+":00";
    root.append(svg("text", {x:Math.max(20, Math.min(w-19,x(i))), y:h-12, "text-anchor":"middle",
      fill:midnight ? "#345175" : "#6c819b", "font-size":11}, label));
  }
  if (!state.hiddenSeries.has("observations")) {
    const width = Math.max(1.3, Math.min(14, spacing * .63));
    rows.forEach((r, i) => {
      if (number(r.observations)) root.append(svg("rect", {x:x(i)-width/2, y:y(r.observations), width,
        height:Math.max(1, y(0)-y(r.observations)), fill:COLORS.observations, opacity:.55, rx:Math.min(3, width/2)}));
    });
  }
  for (const model of modelIds()) {
    if (state.hiddenSeries.has(model)) continue;
    root.append(svg("path", {d:paths(rows, x, y, model), fill:"none", stroke:COLORS[model],
      "stroke-width":w < 600 ? 1.9 : 2.45, "stroke-linejoin":"round", "stroke-linecap":"round",
      "stroke-dasharray":model === "fastforecast" ? "6 4" : "none"}));
    rows.forEach((r, i) => {
      if (number(r[model]) && (spacing > 18 || (!number(rows[i-1]?.[model]) && !number(rows[i+1]?.[model]))))
        root.append(svg("circle", {cx:x(i), cy:y(r[model]), r:2.7, fill:"#fff", stroke:COLORS[model], "stroke-width":1.6}));
    });
  }
  root.append(svg("g", {id:"cursor-guide"}));
  if (state.pinned !== null) {
    const index = rows.findIndex(r => r.time === state.pinned);
    if (index >= 0) showCursor(index);
    else state.pinned = null;
  }
}
function showCursor(index) {
  const g = chartGeometry; if (!g?.rows.length) return;
  index = Math.max(0, Math.min(index, g.rows.length - 1)); state.cursor = index;
  const r = g.rows[index], guide = $("cursor-guide"), tip = $("chart-tooltip");
  guide.replaceChildren(svg("line", {x1:g.x(index), x2:g.x(index), y1:16, y2:g.y(0), stroke:"#657995", "stroke-dasharray":"4 4"}));
  tip.replaceChildren(element("b", {}, stamp(r.time, true)));
  for (const name of ["observations", ...modelIds()]) {
    if (state.hiddenSeries.has(name)) continue;
    if (number(r[name])) guide.append(svg("circle", {cx:g.x(index), cy:g.y(r[name]), r:4, fill:COLORS[name], stroke:"#fff", "stroke-width":2}));
    const row = element("div", {class: "tooltip-row"}), label = element("span");
    const mark = element("i", {class: "legend-dot"}); mark.style.background = COLORS[name];
    label.append(mark, document.createTextNode(seriesName(name)));
    row.append(label, element("strong", {}, `${value(r[name])}${number(r[name]) ? ` · ${r.counts[name]}站` : ""}`)); tip.append(row);
  }
  tip.hidden = false;
  const width = $("hourly-chart").clientWidth;
  tip.style.left = `${Math.max(0, Math.min(width - tip.offsetWidth, g.x(index) + (index / g.rows.length > .6 ? -tip.offsetWidth - 12 : 12)))}px`;
  tip.style.top = "30px";
}
function hideCursor() {
  state.pinned = null;
  $("chart-tooltip").hidden = true;
  $("cursor-guide")?.replaceChildren();
}
function renderTable() {
  const body = $("hourly-table"), fragment = document.createDocumentFragment();
  for (const r of state.rows) {
    const row = element("tr"); row.append(element("td", {}, stamp(r.time, true)));
    for (const name of ["observations", ...modelIds()]) row.append(element("td", {}, value(r[name])));
    fragment.append(row);
  }
  body.replaceChildren(fragment);
}
function beijingDay(instant) { return new Date(instant + 8 * HOUR).toISOString().slice(0, 10); }
function cycleDays() {
  const day = beijingDay(new Date(state.payload.init_time).getTime());
  const midnight = new Date(`${day}T00:00:00+08:00`).getTime();
  return Array.from({length: 7}, (_, i) => beijingDay(midnight + (i + 1) * 24 * HOUR));
}
// HJ 633—2026 表 3。日浓度先修约到整数，O₃ 8 小时分指数最高为 300。
const gradeNames = ["优", "良", "轻度", "中度", "重度", "严重"];
const gradeLimits = {pm25: [35, 60, 115, 150, 250, Infinity], o3: [100, 160, 215, 265, Infinity]};
const calendar = {mode: "lead", batches: null, spots: new Map(), selection: null, sources: []};

function calendarColumns(sameCycle = calendar.mode === "cycle") {
  const init = Date.parse(state.payload.init_time);
  const lead = Number($("calendar-lead").value);
  return Array.from({length:7}, (_, index) => {
    // 按起报日期计算，归档中缺一天时保留空列，不用相邻起报补位。
    const origin = init + (sameCycle ? 0 : index - 6) * 24 * HOUR;
    const day = beijingDay(origin + (sameCycle ? index + 1 : lead) * 24 * HOUR);
    const cycle = beijingDay(origin).replaceAll("-", "") + "12";
    return {cycle, day};
  });
}

function renderGradeKey() {
  const limits = gradeLimits[state.pollutant];
  setText("daily-metric", state.pollutant === "pm25" ? "PM₂.₅ 日均 · μg/m³" : "O₃ 日最大 8 小时均值 · μg/m³");
  $("grade-key").replaceChildren(...limits.map((limit, i) => {
    const start = i ? limits[i-1] + 1 : 0;
    const range = limit === Infinity ? `≥${start}` : `${start}–${limit}`;
    const item = element("span");
    item.append(element("i", {"data-grade": i}), gradeNames[i], element("small", {}, range));
    return item;
  }));
}

function calendarMeasure(row, source) {
  const raw = row?.[state.pollutant];
  if (!number(raw) || raw < 0) {
    if (source === "observations" && row?.status === "current") return {text:"…", label:"统计中"};
    if (source === "observations" && row?.status === "future") return {text:"○", label:"待观测"};
    return {text:"—", label:row ? "缺测" : "无归档"};
  }
  const floor = Math.floor(raw);
  const concentration = raw - floor === .5 && floor % 2 === 0 ? floor : Math.round(raw);
  const grade = gradeLimits[state.pollutant].findIndex(limit => concentration <= limit);
  const partial = row.status === "partial";
  const reading = `${value(raw)} μg/m³`;
  const label = `${reading} · ${gradeNames[grade]} · ${row[state.pollutant + "_count"]} 站`;
  return {grade, reading, text: String(concentration) + (partial ? "*" : ""),
    label: label + (partial ? " · 部分时段缺测" : "")};
}

function calendarTable(source, columns, cities) {
  const name = seriesName(source);
  const panel = element("div", {class:"calendar-panel"});
  const title = element("h3");
  const dot = element("i", {class:"model-chip"});
  dot.style.background = COLORS[source];
  title.append(dot, name);
  const table = element("table", {class:"calendar-table", "aria-label":name});
  const head = table.createTHead().insertRow();
  head.append(element("th", {scope:"col"}, "城市"));
  for (const {day, cycle} of columns) {
    const date = element("th", {scope:"col", title:`${day} · ${cycle.slice(4,6)}/${cycle.slice(6,8)} 20:00 起报`}, day.slice(5).replace("-", "/"));
    if (day === beijingDay(Date.now())) date.setAttribute("aria-current", "date");
    head.append(date);
  }
  const body = table.createTBody();
  for (const city of cities) {
    const tr = body.insertRow();
    const label = element("th", {scope:"row"}, city.name);
    if (city.id === state.catalog.city) label.className = "current-city";
    tr.append(label);
    for (const {day} of columns) {
      const key = `${city.id}/${day}`;
      const spot = calendar.spots.get(key);
      const measure = calendarMeasure(spot.rows.get(source), source);
      const description = `${name} · ${city.name} · ${day} · ${measure.label}`;
      const button = element("button", {"data-spot":key, title:description, "aria-label":description,
        tabindex:key === calendar.selection ? "0" : "-1"}, measure.text);
      if (measure.grade !== undefined) button.dataset.grade = measure.grade;
      tr.insertCell().append(button);
    }
  }
  const scroll = element("div", {class:"calendar-scroll"});
  scroll.append(table);
  panel.append(title, scroll);
  return panel;
}

function selectSpot(key) {
  const spot = calendar.spots.get(key);
  if (!spot) return;
  calendar.selection = key;
  for (const button of $("daily-content").querySelectorAll("[data-spot]")) {
    const selected = button.dataset.spot === key;
    button.setAttribute("aria-pressed", String(selected));
    button.tabIndex = selected ? 0 : -1;
  }
  const {city, day, cycle, rows} = spot;
  const date = element("strong", {}, `${city.name} · ${day.slice(5).replace("-", "/")}`);
  date.append(element("small", {}, `${cycle.slice(4,6)}/${cycle.slice(6,8)} 20:00 起报`));
  const items = calendar.sources.map(source => {
    const measure = calendarMeasure(rows.get(source), source);
    const item = element("span");
    item.append(element("small", {}, seriesName(source)), measure.reading ?? measure.label);
    if (measure.grade !== undefined) item.append(element("b", {"data-grade":measure.grade}, gradeNames[measure.grade]));
    item.title = measure.label;
    return item;
  });
  $("cell-summary").replaceChildren(date, ...items);
  $("calendar-hourly").disabled = !rows.size;
  $("calendar-detail").hidden = false;
}

function renderDaily() {
  renderGradeKey();
  if (!calendar.batches || !state.payload) return;
  const columns = calendarColumns(), cities = state.catalog.cities;
  const names = new Set();
  calendar.spots.clear();
  for (const {cycle, day} of columns) {
    for (const city of cities) {
      calendar.spots.set(`${city.id}/${day}`, {city, day, cycle, rows:new Map()});
    }
    const batch = calendar.batches.find(item => item.cycle === cycle);
    for (const row of batch?.rows || []) {
      if (row.time !== day) continue;
      calendar.spots.get(`${row.city}/${day}`)?.rows.set(row.source, row);
      if (row.source !== "observations") names.add(row.source);
    }
  }
  calendar.sources = [...names, "observations"];
  if (!calendar.spots.has(calendar.selection)) {
    const recent = beijingDay(Date.now() - 24 * HOUR);
    const focus = columns.find(c => c.day === recent) || columns[0];
    calendar.selection = `${state.catalog.city}/${focus.day}`;
  }
  const content = $("daily-content");
  content.replaceChildren(...calendar.sources.map(source => calendarTable(source, columns, cities)));
  selectSpot(calendar.selection);
  const stale = calendar.batches.find(item => item.stale);
  setText("daily-hint", stale?.notice || "— 缺测或无归档　… 统计中　○ 待观测　* 部分时段缺测");
  queueNavigation();
}

async function loadCalendar(changedBatch) {
  if (changedBatch) {
    calendar.batches = null;
    calendar.spots.clear();
  }
  if (!calendar.batches) {
    $("calendar-detail").hidden = true;
    $("daily-content").replaceChildren(element("div", {class:"empty-inline"}, state.payload ? "读取日历…" : "暂无预报批次"));
    setText("daily-hint", "");
  }
  renderGradeKey();
  if (!state.payload) return;
  const signal = state.abort.signal;
  const cycles = calendarColumns(false).map(c => c.cycle);
  try {
    const batches = await window.HZFDataSource.calendar(cycles, state.catalog, signal);
    if (signal.aborted) return;
    if (!batches.length) throw new Error("该时段暂无日历数据");
    calendar.batches = batches;
    renderDaily();
  } catch (error) {
    if (signal.aborted) return;
    calendar.batches = null;
    $("calendar-detail").hidden = true;
    $("daily-content").replaceChildren();
    setText("daily-hint", `${error.message}，稍后自动刷新`);
  }
}

function renderEvaluation() {
  const root = $("evaluation-content"); root.replaceChildren();
  const dates = cycleDays(), start = new Date(`${dates[0]}T01:00:00+08:00`).getTime();
  const end = new Date(`${dates[6]}T00:00:00+08:00`).getTime() + 24 * HOUR;
  const candidates = state.fullRows.filter(r => r.time >= start && r.time <= end);
  const models = modelIds();
  const pairs = models.length ? candidates.filter(r => number(r.observations) && models.every(m => number(r[m]))) : [];
  const summary = element("div", {class: "eval-summary"});
  summary.append(element("strong", {}, String(pairs.length)), element("span", {}, models.length > 1 ? "个共同有效小时 / 168 小时" : "个有效小时 / 168 小时")); root.append(summary);
  setText("evaluation-subtitle", `${pollutantName()} · ${dates[0].slice(5)} — ${dates[6].slice(5)}`);
  if (!pairs.length) root.append(element("div", {class:"empty-inline"}, "暂无共同样本，可切换历史起报"));
  const table = element("table", {class: "eval-table"}), head = element("thead"), header = element("tr"), body = element("tbody");
  for (const title of ["模型", "MAE", "RMSE", "偏差"]) header.append(element("th", {scope: "col"}, title));
  head.append(header); table.append(head, body);
  for (const name of models) {
    const errors = pairs.map(r => r[name] - r.observations);
    const mae = errors.length ? errors.reduce((s, v) => s + Math.abs(v), 0) / errors.length : null;
    const rmse = errors.length ? Math.sqrt(errors.reduce((s, v) => s + v * v, 0) / errors.length) : null;
    const bias = errors.length ? errors.reduce((s, v) => s + v, 0) / errors.length : null;
    const row = element("tr"), label = element("td"), chip = element("i", {class: "model-chip"});
    chip.style.backgroundColor = COLORS[name];
    label.append(chip, document.createTextNode(seriesName(name)));
    row.append(label, element("td", {}, value(mae)), element("td", {}, value(rmse)), element("td", {}, `${bias > .05 ? "+" : ""}${value(bias)}`)); body.append(row);
  }
  root.append(table);
  const daily = element("div", {class: "evaluation-days"});
  for (const day of dates) {
    const count = pairs.filter(r => beijingDay(r.time - HOUR) === day).length;
    const card = element("div");
    card.style.setProperty("--filled", (100 * count / 24) + "%");
    const today = beijingDay(Date.now());
    const status = day > today ? "待观测" : day === today ? "持续更新" : count ? "已配对" : "无有效配对";
    card.append(element("span", {}, day.slice(5).replace("-", "/")), element("strong", {}, `${count} / 24`), element("small", {}, status));
    daily.append(card);
  }
  root.append(daily);
}
function renderPayload() {
  state.fullRows = rowsForChart();
  renderSeriesControls();
  renderTimeline();
  if (state.payload) {
    renderEvaluation();
  } else {
    setText("evaluation-subtitle", "");
    $("evaluation-content").replaceChildren(element("div", {class:"empty-inline"}, "暂无预报批次"));
  }
  $("figure-open").hidden = !figureURL();
  if ($("figure-dialog").open) {
    if (figureURL()) showFigure();
    else $("figure-dialog").close();
  }
  queueNavigation();
}
function figureURL() {
  return window.HZFDataSource.figureURL(state.payload?.figure);
}
function showFigure() {
  const url = figureURL(); if (!url) return;
  setText("figure-info", `${stamp(state.payload.init_time, true)} 起报 · 图片更新 ${stamp(state.payload.figure.updated_at, true)}`);
  $("figure-error").hidden = true;
  if ($("figure-image").src !== url) $("figure-image").src = url;
  $("figure-download").href = url; $("figure-download").download = `${state.payload.cycle}.png`;
  if (!$("figure-dialog").open) $("figure-dialog").showModal();
}
async function refresh(reason = "timer", city = state.catalog?.city || "hangzhou", requestedCycle = null) {
  if (state.busy && reason === "timer") return;
  state.abort?.abort();
  const epoch = ++state.epoch, controller = new AbortController();
  state.abort = controller;
  state.busy = true;
  const timeout = setTimeout(() => controller.abort(), 20000);
  $("refresh").classList.add("loading");
  $("refresh").setAttribute("aria-busy", "true");
  if (reason !== "timer") connection(state.catalog ? "同步中" : "连接中");
  if (["city", "cycle", "calendar"].includes(reason)) $("main").setAttribute("aria-busy", "true");
  try {
    const source = window.HZFDataSource;
    const catalog = await source.catalog(city, controller.signal);
    if (epoch !== state.epoch) return;
    if (catalog.schema_version !== 1 || catalog.city !== city || !catalog.cities?.some(c => c.id === city)
        || !Array.isArray(catalog.cycles)) throw new Error("城市目录正在更新");
    const changedCity = city !== state.catalog?.city;
    const follow = state.cycle === state.catalog?.cycles[0]?.cycle;
    const preferred = requestedCycle || (follow ? null : state.cycle);
    const cycle = catalog.cycles.find(item => item.cycle === preferred)?.cycle || catalog.cycles[0]?.cycle || null;
    if (requestedCycle && cycle !== requestedCycle) throw new Error("所选城市暂无该起报批次");
    const payload = cycle ? await source.cycle(cycle, catalog, controller.signal) : null;
    if (epoch !== state.epoch) return;
    if (cycle && (payload.city !== city || payload.cycle !== cycle)) throw new Error("起报批次正在更新");
    const changedBatch = changedCity || state.cycle !== cycle;
    // 目录和所选批次一起切换，慢请求或切换失败不让其他城市的曲线留在新标题下。
    if (changedCity) {
      state.station = null;
      $("station-search").value = "";
      $("station-grid").scrollTop = 0;
    }
    if (changedBatch) {
      state.offset = 0;
      state.pinned = null;
      state.cursor = 0;
      state.hiddenSeries.clear();
    }
    const redraw = reason !== "timer" || changedBatch || !source.isStatic ||
      state.catalog.generated_at !== catalog.generated_at;
    Object.assign(state, {catalog, payload, cycle});
    if (redraw) {
      renderOverview();
      renderCycles();
      renderPayload();
    }
    if (changedBatch && reason !== "calendar") calendar.selection = null;
    if (redraw || !calendar.batches) loadCalendar(changedBatch);
    const stale = catalog.stale || payload?.stale;
    const latest = catalog.latest_observation_time;
    const delayed = latest && Date.now() - Date.parse(latest) > 3 * HOUR;
    const clock = new Intl.DateTimeFormat("zh-CN", {timeZone:"Asia/Shanghai", hour:"2-digit", minute:"2-digit", hourCycle:"h23"});
    const updated = catalog.generated_at ? clock.format(new Date(catalog.generated_at)) : "";
    connection(stale ? "保留快照" : delayed ? "观测延迟" : `${updated} 更新`, Boolean(stale || delayed));
    notice(stale ? (payload?.notice || catalog.notice) : "");
    setText("refresh-time", `数据快照  ${stamp(catalog.generated_at, true)}  ·  北京时间`);
    return true;
  } catch (error) {
    if (epoch !== state.epoch) return;
    const text = error.name === "AbortError" ? "读取超时" : error.message || "暂时无法连接";
    connection("等待重试", true);
    if (state.catalog) renderCycles();
    notice(`${text} · ${state.catalog ? "保留上次数据" : "稍后自动重试"}`);
    if (!state.catalog) setText("chart-empty", "暂未取得数据");
  } finally {
    clearTimeout(timeout);
    if (epoch === state.epoch) {
      state.busy = false;
      $("main").removeAttribute("aria-busy");
      $("refresh").classList.remove("loading");
      $("refresh").setAttribute("aria-busy", "false");
    }
  }
}
function chooseRange(range, offset = 0) {
  state.range = range;
  state.offset = offset;
  state.pinned = null;
  document.querySelectorAll("[data-range]").forEach(b => b.setAttribute("aria-pressed", String(b.dataset.range === range)));
  renderWindow();
}
$("refresh").addEventListener("click", () => refresh("manual"));
$("cities").addEventListener("click", e => {
  const button = e.target.closest("button[data-city]");
  if (button && (button.dataset.city !== state.catalog.city || state.busy)) refresh("city", button.dataset.city);
});
$("cycle").addEventListener("change", e => refresh("cycle", state.catalog.city, e.target.value));
for (const [id, step] of [["previous", 1], ["next", -1]]) {
  $(id).addEventListener("click", () => {
    const cycle = state.catalog.cycles[$("cycle").selectedIndex + step]?.cycle;
    if (cycle) refresh("cycle", state.catalog.city, cycle);
  });
}
document.querySelectorAll("[data-pollutant]").forEach(button => button.addEventListener("click", () => {
  state.pollutant = button.dataset.pollutant;
  document.querySelectorAll("[data-pollutant]").forEach(b =>
    b.setAttribute("aria-pressed", String(b.dataset.pollutant === state.pollutant)));
  state.station = null;
  renderStations();
  if (state.payload) renderPayload();
  renderDaily();
}));
document.querySelectorAll("[data-range]").forEach(b =>
  b.addEventListener("click", () => chooseRange(b.dataset.range)));
document.querySelectorAll("[data-mode]").forEach(button => button.addEventListener("click", () => {
  calendar.mode = button.dataset.mode;
  document.querySelectorAll("[data-mode]").forEach(b => b.setAttribute("aria-pressed", String(b === button)));
  $("calendar-lead").hidden = calendar.mode === "cycle";
  renderDaily();
}));
$("calendar-lead").addEventListener("change", renderDaily);
function focusCell(event) {
  const cell = event.target.closest("[data-spot]");
  if (cell && calendar.selection !== cell.dataset.spot) selectSpot(cell.dataset.spot);
}
$("daily-content").addEventListener("click", focusCell);
$("daily-content").addEventListener("focusin", focusCell);
$("daily-content").addEventListener("keydown", event => {
  const steps = {ArrowLeft:[0,-1], ArrowRight:[0,1], ArrowUp:[-1,0], ArrowDown:[1,0]};
  const step = steps[event.key], cell = event.target.closest("td");
  if (!step || !cell) return;
  event.preventDefault();
  const row = cell.parentElement;
  const next = row.parentElement.rows[row.sectionRowIndex + step[0]];
  next?.cells[cell.cellIndex + step[1]]?.querySelector("button")?.focus();
});
$("calendar-hourly").addEventListener("click", async () => {
  const spot = calendar.spots.get(calendar.selection);
  if (!spot?.rows.size) return;
  if (state.catalog.city !== spot.city.id || state.cycle !== spot.cycle) {
    if (!await refresh("calendar", spot.city.id, spot.cycle)) return;
  }
  const start = Date.parse(spot.day + "T01:00:00+08:00");
  const offset = state.fullRows.findIndex(row => row.time >= start && row.time < start + 24 * HOUR);
  if (offset < 0) {
    setText("daily-hint", "该日期没有可查看的逐时数据");
    return;
  }
  chooseRange("24", offset);
  $("hourly").scrollIntoView({block:"start"});
  $("hourly-chart").focus({preventScroll:true});
});
$("time-pan").addEventListener("input", e => {
  state.offset = e.target.valueAsNumber;
  state.pinned = null;
  renderWindow();
});
$("station-search").addEventListener("input", renderStations);
$("station-sort").addEventListener("change", renderStations);
$("station-grid").addEventListener("click", e => {
  const item = e.target.closest("[data-station]");
  if (item) selectStation(item.dataset.station);
});
function chooseMarker(e) {
  const marker = e.target.closest("[data-station]");
  if (marker) selectStation(marker.dataset.station, true);
}
$("station-plot").addEventListener("click", chooseMarker);
$("station-plot").addEventListener("keydown", e => {
  if (e.key === "Enter" || e.key === " ") { e.preventDefault(); chooseMarker(e); }
});
$("hourly-table").closest("details").addEventListener("toggle", e => {
  if (e.target.open) renderTable();
});
$("export").addEventListener("click", () => {
  const names = ["observations", ...modelIds()];
  const header = ["北京时间", ...names.map(m => `${seriesName(m)} (${pollutantName()} μg/m³)`)];
  const rows = state.rows.map(r => [beijingDay(r.time) + " " + new Date(r.time + 8*HOUR).toISOString().slice(11,16),
    ...names.map(name => r[name] ?? "")]);
  const content = [header, ...rows].map(row => row.join(",")).join("\r\n");
  const url = URL.createObjectURL(new Blob(["\ufeff", content], {type:"text/csv;charset=utf-8"}));
  const link = element("a", {href:url, download:`${state.catalog.city}-${state.cycle}-${state.pollutant}.csv`});
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
});
document.querySelectorAll(".reference-legend").forEach(legend => legend.addEventListener("click", event => {
  const button = event.target.closest("button[data-series]");
  if (!button) return;
  const name = button.dataset.series;
  if (state.hiddenSeries.has(name)) state.hiddenSeries.delete(name); else state.hiddenSeries.add(name);
  document.querySelectorAll("[data-series]").forEach(other => {
    other.setAttribute("aria-pressed", String(!state.hiddenSeries.has(other.dataset.series)));
  });
  renderTimeline();
}));
const chart = $("hourly-chart");
function pointerIndex(e) {
  const g = chartGeometry, rect = chart.getBoundingClientRect();
  const x = (e.clientX - rect.left) / rect.width * g.w;
  const fraction = (x - g.left) / (g.w - g.left - g.right);
  return Math.max(0, Math.min(g.rows.length-1, Math.round(fraction * (g.rows.length-1))));
}
chart.addEventListener("pointermove", e => {
  if (!chartGeometry?.rows.length || (state.pinned !== null && e.pointerType !== "touch")) return;
  showCursor(pointerIndex(e));
}, {passive:true});
chart.addEventListener("click", e => {
  if (!chartGeometry?.rows.length) return;
  const index = pointerIndex(e), time = chartGeometry.rows[index].time;
  if (state.pinned === time) { hideCursor(); return; }
  state.pinned = time;
  chart.focus({preventScroll:true});
  showCursor(index);
});
chart.addEventListener("pointerleave", () => { if (state.pinned === null) hideCursor(); });
chart.addEventListener("blur", hideCursor);
chart.addEventListener("keydown", e => {
  if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
    e.preventDefault();
    showCursor(state.cursor + (e.key === "ArrowRight" ? 1 : -1));
    state.pinned = state.rows[state.cursor]?.time ?? null;
  }
  if (e.key === "Escape") hideCursor();
});
$("figure-open").addEventListener("click", showFigure);
$("figure-close").addEventListener("click", () => $("figure-dialog").close());
$("figure-image").addEventListener("error", () => { $("figure-error").hidden = false; });
$("figure-dialog").addEventListener("click", e => { if (e.target === $("figure-dialog")) $("figure-dialog").close(); });
const navLinks = [...document.querySelectorAll(".toolbar nav a")];
const sections = navLinks.map(a => document.querySelector(a.getAttribute("href")));
let scrollQueued = false;
function updateNavigation() {
  const offset = document.querySelector(".toolbar").getBoundingClientRect().bottom + 30;
  let active = sections[0];
  for (const section of sections) if (section.getBoundingClientRect().top <= offset) active = section;
  if (window.scrollY + window.innerHeight >= document.documentElement.scrollHeight - 5) active = sections[sections.length - 1];
  navLinks.forEach(a => {
    const selected = a.getAttribute("href") === `#${active.id}`;
    a.classList.toggle("active", selected);
    if (selected) a.setAttribute("aria-current", "location"); else a.removeAttribute("aria-current");
  });
}
function queueNavigation() {
  if (scrollQueued) return; scrollQueued = true;
  requestAnimationFrame(() => {
    scrollQueued = false;
    updateNavigation();
  });
}
window.addEventListener("scroll", queueNavigation, {passive: true});
window.addEventListener("resize", queueNavigation, {passive: true});
window.addEventListener("hashchange", queueNavigation);
updateNavigation();
let resizeTimer;
new ResizeObserver(() => { clearTimeout(resizeTimer); resizeTimer = setTimeout(renderChart, 120); }).observe($("hourly-chart").parentElement);
document.addEventListener("visibilitychange", () => { if (!document.hidden) refresh("timer"); });
refresh("initial");
setInterval(() => { if (!document.hidden) refresh("timer"); }, 30000);
