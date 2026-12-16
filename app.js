(function () {
'use strict';
var d = document, w = window, root = d.documentElement;
function $(s, c) { return (c || d).querySelector(s); }
function $$(s, c) { return Array.prototype.slice.call((c || d).querySelectorAll(s)); }
var reduce = w.matchMedia('(prefers-reduced-motion: reduce)').matches;
var RS = w.RoadScene && w.RoadScene.ok ? w.RoadScene : null;
var TEL = '088 912 2121';

/* ---------- меню ---------- */
var menuBtn = $('#menuBtn'), drawer = $('#drawer');
function setMenu(open) {
  drawer.classList.toggle('open', open); root.classList.toggle('drawer-open', open);
  drawer.toggleAttribute('inert', !open); $('#main').toggleAttribute('inert', open); $('.ftr').toggleAttribute('inert', open);
  menuBtn.setAttribute('aria-expanded', String(open)); menuBtn.textContent = open ? 'Затвори' : 'Меню';
  d.body.style.overflow = open ? 'hidden' : '';
}
menuBtn.addEventListener('click', function () { setMenu(!drawer.classList.contains('open')); });
$$('a', drawer).forEach(function (a) { a.addEventListener('click', function () { setMenu(false); }); });
d.addEventListener('keydown', function (e) { if (e.key === 'Escape' && drawer.classList.contains('open')) { setMenu(false); menuBtn.focus(); } });
w.matchMedia('(min-width:1024px)').addEventListener('change', function () { setMenu(false); });

/* ---------- сцената: скролът движи камиона ---------- */
var ride = $('.ride'), stage = $('#stage'), lab = $('#labStage'), intro = $('#intro'), cue = $('#cue'), hdr = $('#hdr');
var steps = $$('#steps .plate'), RANGE = [[.085, .27], [.27, .465], [.465, .755], [.755, 2]];
var rideOn = !!RS && !reduce, where = 'ride', tick = false;
root.classList.toggle('ride-on', rideOn); root.classList.toggle('no-ride', !rideOn);
if (!RS) root.classList.add('no-gl');

function onScroll() {
  tick = false;
  var vh = w.innerHeight, r = ride.getBoundingClientRect();
  hdr.classList.toggle('solid-bg', r.bottom < hdr.offsetHeight + 4 || (rideOn && -r.top / Math.max(1, r.height - stage.offsetHeight) > .7)); /* на разсъмване небето е светло */
  if (rideOn) {
    var p = Math.min(1, Math.max(0, -r.top / Math.max(1, r.height - stage.offsetHeight)));
    RS.setProgress(p);
    intro.classList.toggle('off', p >= .075); cue.classList.toggle('off', p > .02);
    steps.forEach(function (s, i) { s.classList.toggle('on', p >= RANGE[i][0] && p < RANGE[i][1]); s.classList.toggle('past', p >= RANGE[i][1]); });
  }
  if (RS) {
    var l = lab.getBoundingClientRect(), labSeen = Math.min(l.bottom, vh) - Math.max(l.top, 0), rideSeen = Math.min(r.bottom, vh);
    var next = labSeen > 0 && labSeen * l.width > rideSeen * r.width * .9 ? 'lab' : rideSeen > 0 ? 'ride' : where;
    if (next !== where) { where = next; moveScene(); }
    if ((where === 'lab' ? labSeen : rideSeen) > 0 && !d.hidden) RS.start(); else RS.stop();
  }
}
function moveScene() { RS.mount(where === 'lab' ? lab : stage, where); }
function req() { if (!tick) { tick = true; requestAnimationFrame(onScroll); } }
w.addEventListener('scroll', req, { passive: true }); w.addEventListener('resize', req); d.addEventListener('visibilitychange', onScroll);
/* ако клавиатурата върне фокуса в началния екран, връщаме и пътя */
intro.addEventListener('focusin', function () { if (intro.classList.contains('off')) w.scrollTo(0, 0); });

function boot() { RS.init(booted); }
function booted() {
  if (!RS.ok) { RS.canvas.remove(); RS = null; rideOn = false; root.classList.remove('ride-on'); root.classList.add('no-ride', 'no-gl'); return; }
  /* подготвяме кадър и за калкулатора, за да няма празно място при прехода */
  RS.shot($('#evShot'), 'ev'); RS.mount(lab, 'lab'); RS.mount(stage, 'ride'); where = 'ride'; onScroll();
}
if (RS) {
  RS.mount(stage, 'ride'); if (!rideOn) RS.setProgress(.1);
  /* първо текстът и телефонът, после графиката */
  if (d.readyState === 'complete') setTimeout(boot, 30); else w.addEventListener('load', function () { setTimeout(boot, 30); });
}

/* пауза на движението, една за двете сцени */
$$('.pause').forEach(function (b) { b.addEventListener('click', function () {
  var on = !root.classList.contains('paused'); if (RS) RS.setPaused(on);
  $$('.pause').forEach(function (x) { x.textContent = on ? 'Пусни движението' : 'Спри движението'; });
  root.classList.toggle('paused', on);
}); });

/* ---------- калкулатор ---------- */
/* Цените са от публичния ценоразпис на клиента: с ДДС, ориентировъчни */
var WHAT = {
  tow:     { name: 'Репатрак', price: 50, view: 'tow', say: 'колата не върви, трябва ми репатрак' },
  jump:    { name: 'Подаване на ток', price: 40, view: 'battery', say: 'колата не пали, трябва ми ток' },
  battery: { name: 'Смяна на акумулатор', price: 40, plus: 'акумулатора', view: 'battery', say: 'трябва ми нов акумулатор' },
  tyre:    { name: 'Смяна на гума', price: 55, view: 'flat', say: 'спуках гума' },
  fuel:    { name: 'Доставка на гориво', price: 50, plus: 'горивото', view: 'fuel', say: 'свърши ми горивото' },
  ev:      { name: 'Помощ за електромобил', price: 80, view: 'ev', say: 'електромобилът ми не върви' },
  ditch:   { name: 'Изваждане от канавка, кал или сняг', price: null, view: 'ditch', say: 'колата е в канавка, кал или сняг' },
  kat:     { name: 'Репатрак до КАТ', price: 50, view: 'tow', say: 'трябва ми превоз до КАТ' }
};
var OUT = { base: 80, km: .9 };
var form = $('#calc'), elKm = $('#km'), geo = '', barPrice = $('#barPrice'), bar = $('#bar'), touched = false;
function val(n) { return form.elements[n].value; }
function eur(n) { return n.toFixed(n % 1 ? 2 : 0).replace('.', ',') + ' €'; }
function placeName() { var q = val('where'); return q === 'sofia' ? 'София' : q === 'road' ? $('#road').value : q === 'bansko' ? $('#bansko').value : ($('#town').value || 'Извън София'); }
function signText(pl) { return { 'Извън София': 'Извън\nСофия', 'Елин Пелин': 'Елин\nПелин' }[pl] || pl.replace('АМ ', 'АМ\n'); }
function update() {
  var k = val('what'), q = val('where'), it = WHAT[k], km = +elKm.value, pl = placeName(), out = q !== 'sofia', price, sub;
  $('#subRoad').hidden = q !== 'road'; $('#subTown').hidden = q !== 'town'; $('#subBansko').hidden = q !== 'bansko';
  $('#subKm').hidden = !(q === 'road' || q === 'town') || it.price === null;
  $('#kmOut').textContent = km; elKm.setAttribute('aria-valuetext', km + ' километра');
  if (it.price === null) { price = 'по телефона'; sub = 'Обади се и опиши как е застанала колата. Казваме цената, преди да тръгнем.'; }
  else if (!out) { price = 'от ' + eur(it.price); sub = (it.plus ? 'Плюс цената на ' + it.plus + '. ' : '') + 'Пристигаме за 15 до 30 минути, в пиков час до 40.'; }
  else if (q === 'bansko') { price = 'от ' + eur(OUT.base); sub = 'Плюс от 0,90 € на километър' + (it.plus ? ' и цената на ' + it.plus : '') + '. Имаме постоянен камион за Банско, Разлог и Добринище.'; }
  else { price = 'от ' + eur(Math.round((OUT.base + OUT.km * km) * 100) / 100); sub = 'Сметката: от 80 € плюс ' + km + ' км по 0,90 €.' + (it.plus ? ' Отделно е цената на ' + it.plus + '.' : '') + ' Попитай за колко време идваме.'; }
  $('#resWhat').textContent = it.name + (!out ? ' в София' : pl === 'Извън София' ? ' извън София' : ', ' + pl);
  $('#resPrice').textContent = price; $('#resPrice').classList.toggle('txt-price', it.price === null); $('#resSub').textContent = sub;
  if (touched) { barPrice.hidden = false; barPrice.textContent = it.price === null ? 'Цена по телефона' : price; bar.classList.add('has-price'); }
  if (RS) RS.setLab({ view: it.view, place: signText(pl), alpine: q === 'bansko' });
  var car = $('#car').value.trim(), spot = q === 'road' ? pl + ', около ' + km + ' км от София' : pl;
  $('#msgText').value = 'Здравейте, ' + it.say + '.\nНамирам се: ' + spot + '.' + (geo ? '\nЛокация: ' + geo : '\nАдрес или ориентир: ') + (car ? '\nКола: ' + car : '') + '\nМоля, потвърдете цената и кога идвате.';
}
form.addEventListener('input', function () { touched = true; update(); });
/* новопоявило се поле не бива да остане скрито зад лентата с цената */
form.addEventListener('change', function (e) {
  if (e.target.name !== 'where') return;
  var sub = $$('.sub', form).filter(function (x) { return !x.hidden; }).pop(); if (!sub) return;
  var res = $('#result'), edge = w.getComputedStyle(res).position === 'sticky' ? res.getBoundingClientRect().top : w.innerHeight - bar.offsetHeight, over = sub.getBoundingClientRect().bottom + 14 - edge;
  if (over > 0) w.scrollBy({ top: over, behavior: reduce ? 'auto' : 'smooth' });
});
form.addEventListener('submit', function (e) { e.preventDefault(); });
$('#car').addEventListener('input', update);

function pick(o) {
  if (o.what) form.elements.what.value = o.what;
  if (o.where) form.elements.where.value = o.where;
  if (o.town) $('#town').value = o.town;
  if (o.bansko) $('#bansko').value = o.bansko;
  touched = true; update();
}
$$('[data-what]').forEach(function (a) { a.addEventListener('click', function () { pick({ what: a.dataset.what, where: a.dataset.where }); }); });

/* локация: само при натискане, остава в браузъра */
$('#geo').addEventListener('click', function () {
  var st = $('#geoSt'), b = this;
  if (!navigator.geolocation) { st.textContent = 'Този браузър не дава локация. Кажи ни адреса по телефона.'; return; }
  st.textContent = 'Търсим те. Ако браузърът пита, разреши достъпа.'; b.setAttribute('aria-disabled', 'true');
  navigator.geolocation.getCurrentPosition(function (p) {
    var la = p.coords.latitude.toFixed(5), lo = p.coords.longitude.toFixed(5);
    geo = 'https://maps.google.com/?q=' + la + ',' + lo; b.removeAttribute('aria-disabled');
    st.textContent = 'Готово. Координатите ти са ' + la + ', ' + lo + '. Прочети ги по телефона или виж готовото съобщение.';
    $('span', b).textContent = 'Обнови локацията'; update();
  }, function () { b.removeAttribute('aria-disabled'); st.textContent = 'Не получихме локацията. Кажи ни адреса или най-близкия ориентир по телефона.'; }, { enableHighAccuracy: true, timeout: 12000, maximumAge: 30000 });
});

/* съобщение (демо) */
var msg = $('#msg'), msgBtn = $('#msgBtn'), msgSt = $('#msgSt');
msgBtn.addEventListener('click', function () {
  var o = msg.hidden; msg.hidden = !o; msgBtn.setAttribute('aria-expanded', String(o));
  msgBtn.textContent = o ? 'Скрий съобщението' : 'Подготви съобщение'; msgSt.textContent = '';
});
$('#copy').addEventListener('click', function () {
  var t = $('#msgText');
  function ok() { msgSt.textContent = 'Текстът е копиран.'; }
  function no() { t.focus(); t.select(); msgSt.textContent = 'Текстът е маркиран. Копирай го ръчно.'; }
  if (navigator.clipboard && w.isSecureContext) navigator.clipboard.writeText(t.value).then(ok, no); else no();
});
$('#send').addEventListener('click', function () { msgSt.textContent = 'Демо: нищо не е изпратено. В истинския сайт тук ще се отвори съобщение до ' + TEL + ' с този текст.'; });

/* ---------- часовникът: цената не зависи от часа ---------- */
var ck = $('#ck'), clock = $('.clock'), orb = $('#orb'), arc = $('.arc');
var SKY = [[0, [11,22,64]], [5, [24,30,92]], [7, [126,58,92]], [9.5, [20,84,190]], [16, [20,84,190]], [18, [134,58,74]], [20, [28,32,96]], [24, [11,22,64]]];
function clockUpdate() {
  var m = +ck.value, h = m / 60, i = 0;
  while (i < SKY.length - 2 && h > SKY[i + 1][0]) i++;
  var a = SKY[i], b = SKY[i + 1], t = Math.min(1, (h - a[0]) / (b[0] - a[0]));
  clock.style.setProperty('--sky', 'rgb(' + a[1].map(function (x, j) { return Math.round(x + (b[1][j] - x) * t); }) + ')');
  var s = String(Math.floor(h)).padStart(2, '0') + ':' + String(m % 60).padStart(2, '0');
  $('#ckTime').textContent = s; ck.setAttribute('aria-valuetext', s + ', цената остава от 50 €');
  /* слънцето е горе от 7 до 18 ч., луната през останалото време */
  var day = h >= 7 && h < 18, u = day ? (h - 7) / 11 : ((h + 6) % 24) / 13, v = 1 - u;
  var x = 3 * v * v * u * .25 + 3 * v * u * u * .75 + u * u * u, y = (3 * v * v * u * 220 + 3 * v * u * u * 220 + (v * v * v + u * u * u) * 10) / 240;
  orb.classList.toggle('sun', day);
  orb.style.transform = 'translate(' + (x * arc.clientWidth).toFixed(1) + 'px,' + (-y * arc.clientHeight).toFixed(1) + 'px)';
}
ck.addEventListener('input', clockUpdate); w.addEventListener('resize', clockUpdate); clockUpdate();
$$('.seg button').forEach(function (b) { b.addEventListener('click', function () {
  $$('.seg button').forEach(function (x) { x.setAttribute('aria-pressed', String(x === b)); }); $('#ckDay').textContent = b.dataset.d;
}); });

/* ---------- карта: истински координати, опростени пътища ---------- */
var NS = 'http://www.w3.org/2000/svg', map = $('#map');
function xy(lon, lat) { return [44 + (lon - 22.88) * .738 * 610, 40 + (42.98 - lat) * 610]; }
function el(n, a, p, t) { var e = d.createElementNS(NS, n); for (var k in a) e.setAttribute(k, a[k]); if (t) e.textContent = t; (p || map).appendChild(e); return e; }
function path(pts) { return 'M' + pts.map(function (q) { return xy(q[0], q[1]).map(function (n) { return n.toFixed(1); }).join(' '); }).join('L'); }
var ROADS = [
  [[23.25,42.74],[23.15,42.80],[23.04,42.852],[22.93,42.922],[22.80,42.985]], [[23.38,42.63],[23.45,42.52],[23.50,42.42],[23.553,42.337]],
  [[23.10,41.885],[23.28,41.90],[23.468,41.886],[23.489,41.838],[23.563,41.821]], [[23.24,42.76],[23.217,42.817]], [[23.25,42.72],[23.20,42.764]], [[23.42,42.685],[23.603,42.669]]];
var MWS = [
  [[23.42,42.665],[23.593,42.604],[23.72,42.50],[23.817,42.433],[24.05,42.32]], [[23.41,42.72],[23.60,42.80],[23.794,42.907],[24.05,42.96]],
  [[23.24,42.655],[23.12,42.60],[23.05,42.585],[23.11,42.42],[23.14,42.27],[23.08,42.02],[23.10,41.885],[23.17,41.74]]];
var TOWNS = [['Божурище',23.20,42.764,'w'],['Сливница',23.038,42.852,'w'],['Драгоман',22.931,42.922,'e'],['Костинброд',23.217,42.817,'e'],['Ботевград',23.794,42.907,'w'],['Елин Пелин',23.603,42.669,'e'],['Нови хан',23.593,42.604,'e'],['Ихтиман',23.817,42.433,'w'],['Самоков',23.553,42.337,'e'],['Перник',23.038,42.592,'w'],['Разлог',23.468,41.886,'n'],['Банско',23.489,41.838,'w'],['Добринище',23.563,41.821,'x']];
ROADS.forEach(function (r) { el('path', { 'class': 'rd-c', d: path(r) }); });
ROADS.forEach(function (r) { el('path', { 'class': 'rd', d: path(r) }); });
MWS.forEach(function (r) { el('path', { 'class': 'mw', d: path(r) }); el('path', { 'class': 'mw-d', d: path(r) }); });
var C0 = xy(23.325, 42.69);
el('ellipse', { 'class': 'ring', cx: C0[0], cy: C0[1], rx: 46, ry: 41 });
var routeEl = el('path', { 'class': 'route', d: '' });
el('text', { 'class': 'sof', x: C0[0], y: C0[1] + 9, 'text-anchor': 'middle' }, null, 'София');
[['Тракия',23.70,42.53],['Хемус',23.60,42.80],['Струма',23.12,42.16]].forEach(function (q) {
  var p = xy(q[1], q[2]), g = el('g', { 'class': 'mwl' }), wd = q[0].length * 10 + 22;
  el('rect', { x: p[0] - wd / 2, y: p[1] - 14, width: wd, height: 28, rx: 6 }, g); el('text', { x: p[0], y: p[1] + 5, 'text-anchor': 'middle' }, g, q[0]);
});
var towns = $('#towns'), go = $('#coverGo'), cur = null;
var LBL = { w: [-13, 6, 'end'], e: [13, 6, 'start'], n: [0, -15, 'middle'], x: [13, 14, 'start'] };
TOWNS.forEach(function (t) {
  var p = xy(t[1], t[2]), o = LBL[t[3]], g = el('g', { 'class': 'town' });
  el('circle', { 'class': 'dot', cx: p[0], cy: p[1], r: 7 }, g); el('text', { x: p[0] + o[0], y: p[1] + o[1], 'text-anchor': o[2] }, g, t[0]);
  var b = d.createElement('button'); b.type = 'button'; b.textContent = t[0]; b.setAttribute('aria-pressed', 'false'); towns.appendChild(b);
  b.addEventListener('click', function () {
    $$('.town', map).forEach(function (x) { x.classList.toggle('on', x === g); });
    $$('button', towns).forEach(function (x) { x.setAttribute('aria-pressed', String(x === b)); });
    var dx = p[0] - C0[0], dy = p[1] - C0[1], k = 50 / Math.hypot(dx, dy);
    routeEl.setAttribute('d', 'M' + (C0[0] + dx * k) + ' ' + (C0[1] + dy * k) + 'L' + p.join(' '));
    if (!reduce && routeEl.animate) routeEl.animate([{ strokeDashoffset: 0 }, { strokeDashoffset: -130 }], { duration: 900, easing: 'ease-out' });
    cur = t[0]; go.hidden = false; go.textContent = 'Виж цената за ' + t[0];
  });
});
go.addEventListener('click', function () { pick(['Банско', 'Разлог', 'Добринище'].indexOf(cur) >= 0 ? { where: 'bansko', bansko: cur } : { where: 'town', town: cur }); });

/* ---------- форма за фирми (демо) ---------- */
var RULES = {
  'b-name': function (v) { return v.trim() ? '' : 'Напиши името на фирмата.'; },
  'b-tel': function (v) { return v.replace(/\D/g, '').length >= 9 ? '' : 'Напиши телефон с поне 9 цифри, напр. 0888 123 456.'; },
  'b-n': function (v) { return +v >= 1 ? '' : 'Напиши колко автомобила имаш, поне 1.'; }
};
function check(id) {
  var i = $('#' + id), e = $('#' + id + '-e'), m = RULES[id](i.value); e.textContent = m;
  if (m) { i.setAttribute('aria-invalid', 'true'); i.setAttribute('aria-describedby', id + '-e'); } else { i.removeAttribute('aria-invalid'); i.removeAttribute('aria-describedby'); }
  return !m;
}
Object.keys(RULES).forEach(function (id) { $('#' + id).addEventListener('input', function () { if (this.getAttribute('aria-invalid')) check(id); $('#b-st').textContent = ''; }); });
$('#b2b').addEventListener('submit', function (e) {
  e.preventDefault();
  var bad = Object.keys(RULES).filter(function (id) { return !check(id); });
  $('#b-st').textContent = bad.length ? '' : 'Демо: данните са наред, но нищо не е изпратено. За истинска оферта се обади на ' + TEL + '.';
  if (bad.length) $('#' + bad[0]).focus();
});

/* ---------- контакт за телефона (файлът се създава в браузъра) ---------- */
$('#vcf').addEventListener('click', function () {
  var v = ['BEGIN:VCARD', 'VERSION:3.0', 'N:;Пътна помощ София;;;', 'FN:Пътна помощ София', 'ORG:ОКей Евротранс', 'TEL;TYPE=CELL:+359889122121', 'EMAIL:info@patnapomoshtsofia.bg', 'END:VCARD'].join('\r\n');
  var a = d.createElement('a'); a.href = URL.createObjectURL(new Blob([v], { type: 'text/vcard' })); a.download = 'patna-pomosht-sofia.vcf';
  d.body.appendChild(a); a.click(); a.remove(); setTimeout(function () { URL.revokeObjectURL(a.href); }, 4000);
});

update(); onScroll();
})();
