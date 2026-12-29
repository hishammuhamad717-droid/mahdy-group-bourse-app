/* أبلكيشن المهدي جروب للدواجن — واجهة الهاتف والتابلت والويب المباشرة */
'use strict';

const DEFAULT_CATEGORIES = [
    'شركة إنتاج الدواجن',
    'شركة إنتاج الأعلاف',
    'شركة إنتاج الأدوية',
    'مربي تسمين المحطات والعنابر الكبيرة',
    'شركة توزيع الكتاكيت',
    'موزع / مكتب توزيع',
    'مكتب',
    'مكتب توزيع',
    'مكتب بيطري',
    'مربي دواجن تسمين',
    'مربي دواجن أعمار',
    'مربي بياض',
    'مجزر لحم',
    'سمسار لحم',
    'تاجر لحم',
    'تاجر بيض مائدة',
    'آخر',
];

const DEFAULT_JOB_TITLES = [
    'صاحب شركة',
    'رئيس مجلس إدارة',
    'عضو مجلس إدارة',
    'مدير عام',
    'مدير مبيعات',
    'مدير تسويق',
    'مدير قطاع',
    'مدير منطقة',
    'مشرف مبيعات',
    'مندوب مبيعات',
    'طبيب بيطري',
    'مهندس زراعي',
    'مدير مزرعة',
    'صاحب مكتب',
    'موزع',
    'تاجر',
    'سمسار',
    'آخر',
];

let appSettings = {
    one_time_registration_only: true,
    allow_customer_edit: true,
};
let currentPrices = [];
let publicNotifications = [];
let locationsData = {};
let govOrder = [];
let selectedCategories = [];
let myRegistration = null;
let editingRegId = null;
let wsConn = null;
let wsRetryTimer = null;
let deferredInstallPrompt = null;
let toastTimer = null;
let alertTimer = null;

function getDeviceId() {
    let id = localStorage.getItem('mahdy_device_id');
    if (!id) {
        id = 'dev_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 10);
        localStorage.setItem('mahdy_device_id', id);
    }
    return id;
}

function detectClientSource() {
    const ua = (navigator.userAgent || '').toLowerCase();
    if (ua.includes('mahdyandroidapp') || ua.includes('; wv')) return 'android';
    if (/android|iphone|ipad|ipod|mobile/.test(ua)) return 'mobile';
    return 'web';
}

function showToast(msg) {
    const t = document.getElementById('toast');
    const m = document.getElementById('toast-msg');
    if (!t || !m) return;
    m.textContent = msg;
    t.classList.remove('hidden');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => t.classList.add('hidden'), 2800);
}

function playNotificationChime(isUpdate = false) {
    try {
        const Ctx = window.AudioContext || window.webkitAudioContext;
        if (!Ctx) return;
        const ctx = new Ctx();
        const freqs = isUpdate ? [660, 880, 1046] : [523, 659, 784, 1046];
        freqs.forEach((f, i) => {
            const osc = ctx.createOscillator();
            const gain = ctx.createGain();
            osc.type = isUpdate ? 'triangle' : 'sine';
            osc.frequency.value = f;
            gain.gain.setValueAtTime(0.001, ctx.currentTime + i * 0.11);
            gain.gain.exponentialRampToValueAtTime(0.18, ctx.currentTime + i * 0.11 + 0.02);
            gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + i * 0.11 + 0.25);
            osc.connect(gain);
            gain.connect(ctx.destination);
            osc.start(ctx.currentTime + i * 0.11);
            osc.stop(ctx.currentTime + i * 0.11 + 0.28);
        });
    } catch (_) {}
}

function showPriceAlert(notif) {
    const banner = document.getElementById('price-alert-banner');
    const inner = document.getElementById('price-alert-inner');
    const icon = document.getElementById('price-alert-icon');
    const titleEl = document.getElementById('price-alert-title');
    const bodyEl = document.getElementById('price-alert-body');
    const timeEl = document.getElementById('price-alert-time');
    if (!banner || !inner) return;

    const isUpdate = notif.event_type === 'price_update' || notif.event_type === 'update';
    inner.className = isUpdate
        ? 'rounded-2xl shadow-2xl border-2 border-amber-300 bg-gradient-to-l from-[#8b0000] via-[#b45309] to-[#7c2d12] p-3.5 text-white flex items-start gap-3'
        : 'rounded-2xl shadow-2xl border-2 border-amber-300 bg-gradient-to-l from-[#0f172a] via-[#1b3b17] to-[#2d5a27] p-3.5 text-white flex items-start gap-3';
    icon.innerHTML = isUpdate ? '<i class="fa-solid fa-pen-to-square"></i>' : '<i class="fa-solid fa-bullhorn"></i>';
    titleEl.textContent = notif.title || (isUpdate ? '✏️ تم تعديل سعر اليوم' : '📢 تم الإعلان عن سعر اليوم');
    bodyEl.textContent = notif.body || '';
    timeEl.textContent = notif.created_at || new Date().toLocaleString('ar-EG');

    banner.classList.remove('hidden');
    clearTimeout(alertTimer);
    alertTimer = setTimeout(() => banner.classList.add('hidden'), 12000);

    playNotificationChime(isUpdate);

    // Native Browser / Android WebView Notification
    if (window.MahdyAndroidBridge && typeof window.MahdyAndroidBridge.showNotification === 'function') {
        try {
            window.MahdyAndroidBridge.showNotification(titleEl.textContent, bodyEl.textContent);
        } catch (_) {}
    } else if ('Notification' in window && Notification.permission === 'granted') {
        if (navigator.serviceWorker && navigator.serviceWorker.ready) {
            navigator.serviceWorker.ready
                .then((reg) =>
                    reg.showNotification(titleEl.textContent, {
                        body: bodyEl.textContent,
                        icon: '/web/icons/icon-192.png',
                        badge: '/web/icons/icon-192.png',
                        tag: isUpdate ? 'mahdy-price-update' : 'mahdy-price-announce',
                        renotify: true,
                    })
                )
                .catch(() => new Notification(titleEl.textContent, { body: bodyEl.textContent, icon: '/web/icons/icon-192.png' }));
        } else {
            new Notification(titleEl.textContent, { body: bodyEl.textContent, icon: '/web/icons/icon-192.png' });
        }
    }
}

function hidePriceAlert() {
    document.getElementById('price-alert-banner')?.classList.add('hidden');
}

async function enableBrowserNotifications() {
    if (!('Notification' in window)) {
        showToast('المتصفح لا يدعم الإشعارات المنبثقة، ستظهر داخل التطبيق.');
        return;
    }
    const perm = await Notification.requestPermission();
    if (perm === 'granted') {
        showToast('تم تفعيل إشعارات الأسعار الفورية بنجاح!');
        document.getElementById('notif-perm-btn')?.classList.add('bg-amber-500/80');
    } else {
        showToast('لم يتم السماح بالإشعارات من إعدادات المتصفح');
    }
}

// ----------------------- Rendering Prices -----------------------

function renderSettings(settings) {
    if (!settings) return;
    appSettings = { ...appSettings, ...settings };
    const title = settings.app_title || 'بورصة المهدي جروب للدواجن';
    document.getElementById('header-app-title').textContent = title;
    document.getElementById('home-app-title').textContent = title;
    document.getElementById('header-bulletin-date').textContent = settings.bulletin_date || '';
    document.getElementById('home-bulletin-full').textContent = settings.bulletin_date ? `نشرة يوم: ${settings.bulletin_date}` : '';
    document.getElementById('home-disclaimer-text').textContent = settings.disclaimer_text || '';
    document.getElementById('form-heading-text').textContent = settings.form_heading || '';

    const badge = document.getElementById('last-price-status-badge');
    if (badge && settings.last_price_event_type) {
        badge.classList.remove('hidden');
        if (settings.last_price_event_type === 'update') {
            badge.className = 'self-center sm:self-auto text-[10px] md:text-xs font-black px-2.5 py-1 rounded-full bg-amber-100 dark:bg-amber-900/40 text-amber-900 dark:text-amber-300 border border-amber-300';
            badge.innerHTML = `<i class="fa-solid fa-pen-to-square ml-1"></i> تم التعديل: ${settings.last_price_event_at || ''}`;
        } else {
            badge.className = 'self-center sm:self-auto text-[10px] md:text-xs font-black px-2.5 py-1 rounded-full bg-emerald-100 dark:bg-emerald-900/40 text-emerald-900 dark:text-emerald-300 border border-emerald-300';
            badge.innerHTML = `<i class="fa-solid fa-bullhorn ml-1"></i> تم الإعلان: ${settings.last_price_event_at || ''}`;
        }
    }
    updateMyRegCard();
}

function renderPrices(prices) {
    currentPrices = Array.isArray(prices) ? prices : [];
    const container = document.getElementById('home-quick-highlights');
    if (!container) return;

    const groups = new Map();
    currentPrices.forEach((p) => {
        if (!groups.has(p.group_key)) {
            groups.set(p.group_key, { key: p.group_key, label: p.group_label, items: [] });
        }
        groups.get(p.group_key).items.push(p);
    });

    const colorStyles = {
        mahdy: 'from-[#1b3b17] to-[#2d5a27] border-emerald-500/40 text-white',
        market: 'from-[#0f172a] to-[#1e293b] border-slate-500/40 text-white',
        meat: 'from-[#7f1d1d] to-[#991b1b] border-amber-400/50 text-white',
    };

    container.innerHTML = Array.from(groups.values())
        .map((g) => {
            const cls = colorStyles[g.key] || 'from-amber-700 to-amber-800 border-amber-400/40 text-white';
            const rowsHtml = g.items
                .map(
                    (item) => `
                    <div class="bg-white/10 rounded-xl px-2.5 py-1.5 flex items-center justify-between gap-2">
                        <span class="text-[11px] font-bold text-white/90">${item.label}</span>
                        <span class="text-sm md:text-base font-black text-amber-300">${item.value || '-'} <span class="text-[9px] font-bold text-white/80">${item.unit || ''}</span></span>
                    </div>`
                )
                .join('');
            return `
                <div class="bg-gradient-to-br ${cls} border rounded-2xl p-3 space-y-2 shadow-sm">
                    <div class="text-xs font-black tracking-wide text-amber-200 border-b border-white/15 pb-1.5 truncate">${g.label}</div>
                    <div class="space-y-1.5">${rowsHtml}</div>
                </div>`;
        })
        .join('');
}

// ----------------------- Notifications History -----------------------

function updateNotifBadge() {
    const badge = document.getElementById('notif-count-badge');
    if (!badge) return;
    if (publicNotifications.length > 0) {
        badge.textContent = Math.min(publicNotifications.length, 99);
        badge.classList.remove('hidden');
    } else {
        badge.classList.add('hidden');
    }
}

function openNotifHistory() {
    const list = document.getElementById('notif-history-list');
    if (!list) return;
    list.innerHTML = publicNotifications.length
        ? publicNotifications
              .map((n) => {
                  const isUpdate = n.event_type === 'price_update';
                  return `
                    <div class="rounded-xl p-3 border ${
                        isUpdate
                            ? 'bg-amber-50 dark:bg-amber-950/20 border-amber-300 dark:border-amber-800'
                            : 'bg-emerald-50 dark:bg-emerald-950/20 border-emerald-300 dark:border-emerald-800'
                    }">
                        <div class="font-black text-xs ${isUpdate ? 'text-amber-900 dark:text-amber-300' : 'text-[#1b3b17] dark:text-emerald-300'}">${n.title}</div>
                        <div class="text-[11px] font-bold text-slate-700 dark:text-slate-200 mt-1 leading-relaxed">${n.body}</div>
                        <div class="text-[10px] text-slate-500 mt-1">${n.created_at || ''}</div>
                    </div>`;
              })
              .join('')
        : '<div class="text-center py-8 text-slate-400 font-bold">لا توجد إشعارات أسعار بعد</div>';
    document.getElementById('notif-modal').classList.remove('hidden');
    document.getElementById('notif-modal').classList.add('flex');
}

function closeNotifHistory() {
    document.getElementById('notif-modal').classList.add('hidden');
    document.getElementById('notif-modal').classList.remove('flex');
}

// ----------------------- WebSocket Live Sync -----------------------

function setWsStatus(connected) {
    const dot = document.getElementById('ws-dot');
    const lbl = document.getElementById('ws-label');
    if (!dot || !lbl) return;
    if (connected) {
        dot.className = 'w-1.5 h-1.5 rounded-full bg-emerald-400 live-dot';
        lbl.textContent = 'مباشر';
    } else {
        dot.className = 'w-1.5 h-1.5 rounded-full bg-amber-400';
        lbl.textContent = 'جاري الربط';
    }
}

function connectWebSocket() {
    clearTimeout(wsRetryTimer);
    const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const url = `${proto}//${window.location.host}/ws/public`;
    try {
        wsConn = new WebSocket(url);
    } catch (_) {
        wsRetryTimer = setTimeout(connectWebSocket, 3000);
        return;
    }

    wsConn.onopen = () => {
        setWsStatus(true);
        wsConn._ping = setInterval(() => {
            if (wsConn && wsConn.readyState === WebSocket.OPEN) wsConn.send('ping');
        }, 25000);
    };

    wsConn.onmessage = (ev) => {
        if (ev.data === 'pong') return;
        try {
            const msg = JSON.parse(ev.data);
            if (msg.type === 'connected') {
                if (msg.settings) renderSettings(msg.settings);
                if (msg.prices) renderPrices(msg.prices);
            } else if (msg.type === 'price_event') {
                if (msg.settings) renderSettings(msg.settings);
                if (msg.prices) renderPrices(msg.prices);
                if (msg.notification) {
                    publicNotifications.unshift(msg.notification);
                    updateNotifBadge();
                    showPriceAlert(msg.notification);
                }
            } else if (msg.type === 'settings_updated') {
                renderSettings(msg.settings);
                showToast('تم تحديث إعدادات التطبيق من الإدارة');
            }
        } catch (_) {}
    };

    wsConn.onclose = () => {
        setWsStatus(false);
        if (wsConn && wsConn._ping) clearInterval(wsConn._ping);
        wsRetryTimer = setTimeout(connectWebSocket, 3000);
    };

    wsConn.onerror = () => {
        try { wsConn.close(); } catch (_) {}
    };
}

// ----------------------- Locations (Governorate -> Center -> Village) -----------------------

function initGovOrder() {
    const allGovs = Object.keys(locationsData || {});
    try {
        const saved = JSON.parse(localStorage.getItem('mahdi_govs_order') || '[]');
        govOrder = Array.isArray(saved) ? saved.filter((g) => allGovs.includes(g)) : [];
    } catch (_) {
        govOrder = [];
    }
    allGovs.forEach((g) => {
        if (!govOrder.includes(g)) govOrder.push(g);
    });
}

function getOrderedCenters(gov) {
    if (!gov || !locationsData[gov]) return [];
    const keys = Object.keys(locationsData[gov]);
    try {
        const saved = JSON.parse(localStorage.getItem('mahdi_centers_order_' + gov) || '[]');
        const list = Array.isArray(saved) ? saved.filter((c) => keys.includes(c)) : [];
        keys.forEach((c) => {
            if (!list.includes(c)) list.push(c);
        });
        return list;
    } catch (_) {
        return keys;
    }
}

function closeAllLocMenus(except = '') {
    ['gov', 'center', 'village'].forEach((k) => {
        if (k !== except) document.getElementById(`loc-${k}-menu`)?.classList.add('hidden');
    });
}

function toggleLocMenu(type) {
    const menu = document.getElementById(`loc-${type}-menu`);
    if (!menu) return;
    const isHidden = menu.classList.contains('hidden');
    closeAllLocMenus(isHidden ? type : '');
    if (isHidden) {
        if (type === 'gov') renderGovList();
        if (type === 'center') renderCenterList();
        menu.classList.remove('hidden');
        document.getElementById(`loc-${type}-search`)?.focus();
    } else {
        menu.classList.add('hidden');
    }
}

function renderGovList() {
    const box = document.getElementById('loc-gov-items');
    if (!box) return;
    const q = (document.getElementById('loc-gov-search')?.value || '').trim();
    const cur = document.getElementById('reg-gov').value;
    const list = govOrder.filter((g) => !q || g.includes(q));
    if (!list.length) {
        box.innerHTML = '<div class="px-3 py-3 text-center text-xs text-slate-400 font-bold">لا توجد نتائج</div>';
        return;
    }
    box.innerHTML = list
        .map((g, i) => {
            const realIdx = govOrder.indexOf(g);
            const selected = g === cur;
            return `
            <div class="flex items-center justify-between gap-2 px-2.5 py-2 hover:bg-emerald-50/70 dark:hover:bg-slate-800 ${selected ? 'bg-emerald-50 dark:bg-emerald-900/30' : ''}">
                <button type="button" onclick="selectGov(${JSON.stringify(g).replace(/"/g, '&quot;')})" class="flex-1 text-right text-xs font-bold ${selected ? 'text-[#1b3b17] dark:text-emerald-300' : ''}">${i + 1} - ${g}</button>
                <div class="flex items-center gap-1 shrink-0">
                    <button type="button" onclick="event.stopPropagation(); moveGov(${realIdx}, -1)" ${realIdx === 0 ? 'disabled' : ''} class="w-6 h-6 rounded border bg-slate-50 dark:bg-slate-800 text-[10px] disabled:opacity-30"><i class="fa-solid fa-arrow-up"></i></button>
                    <button type="button" onclick="event.stopPropagation(); moveGov(${realIdx}, 1)" ${realIdx === govOrder.length - 1 ? 'disabled' : ''} class="w-6 h-6 rounded border bg-slate-50 dark:bg-slate-800 text-[10px] disabled:opacity-30"><i class="fa-solid fa-arrow-down"></i></button>
                </div>
            </div>`;
        })
        .join('');
}

function moveGov(idx, dir) {
    const ni = idx + dir;
    if (ni < 0 || ni >= govOrder.length) return;
    [govOrder[idx], govOrder[ni]] = [govOrder[ni], govOrder[idx]];
    localStorage.setItem('mahdi_govs_order', JSON.stringify(govOrder));
    renderGovList();
}

function selectGov(gov, keepCenter = false) {
    document.getElementById('reg-gov').value = gov;
    const lbl = document.getElementById('loc-gov-label');
    lbl.textContent = gov || 'اختر المحافظة...';
    lbl.classList.toggle('text-slate-400', !gov);
    document.getElementById('clear-gov-btn')?.classList.toggle('hidden', !gov);
    document.getElementById('loc-gov-menu')?.classList.add('hidden');
    if (!keepCenter) clearCenter();
}

function clearGov() {
    selectGov('', false);
}

function renderCenterList() {
    const box = document.getElementById('loc-center-items');
    if (!box) return;
    const gov = document.getElementById('reg-gov').value;
    if (!gov) {
        box.innerHTML = '<div class="px-3 py-3 text-center text-xs text-slate-400 font-bold">اختر المحافظة أولاً</div>';
        return;
    }
    const q = (document.getElementById('loc-center-search')?.value || '').trim();
    const cur = document.getElementById('reg-center').value;
    const centers = getOrderedCenters(gov).filter((c) => !q || c.includes(q));
    if (!centers.length) {
        box.innerHTML = '<div class="px-3 py-3 text-center text-xs text-slate-400 font-bold">لا توجد نتائج</div>';
        return;
    }
    box.innerHTML = centers
        .map((c, i) => {
            const selected = c === cur;
            return `
            <div class="flex items-center justify-between gap-2 px-2.5 py-2 hover:bg-emerald-50/70 dark:hover:bg-slate-800 ${selected ? 'bg-emerald-50 dark:bg-emerald-900/30' : ''}">
                <button type="button" onclick="selectCenter(${JSON.stringify(c).replace(/"/g, '&quot;')})" class="flex-1 text-right text-xs font-bold ${selected ? 'text-[#1b3b17] dark:text-emerald-300' : ''}">${i + 1} - ${c}</button>
            </div>`;
        })
        .join('');
}

function selectCenter(center, keepVillage = false) {
    document.getElementById('reg-center').value = center;
    const gov = document.getElementById('reg-gov').value;
    const lbl = document.getElementById('loc-center-label');
    lbl.textContent = center || (gov ? 'اختر المركز / المدينة...' : 'اختر المحافظة أولاً...');
    lbl.classList.toggle('text-slate-400', !center);
    document.getElementById('clear-center-btn')?.classList.toggle('hidden', !center);
    document.getElementById('loc-center-menu')?.classList.add('hidden');
    if (!keepVillage) clearVillage();
}

function clearCenter() {
    selectCenter('', false);
}

function openVillageMenu() {
    renderVillageList();
    document.getElementById('loc-village-menu')?.classList.remove('hidden');
}

function renderVillageList() {
    const input = document.getElementById('reg-village');
    const clearBtn = document.getElementById('clear-village-btn');
    const box = document.getElementById('loc-village-items');
    if (!box || !input) return;
    clearBtn?.classList.toggle('hidden', !input.value.trim());

    const gov = document.getElementById('reg-gov').value;
    const center = document.getElementById('reg-center').value;
    const q = input.value.trim();
    const villages = (gov && center && locationsData[gov] && locationsData[gov][center]) || [];
    const filtered = villages.filter((v) => !q || v.includes(q)).slice(0, 80);

    if (!filtered.length) {
        box.innerHTML = `<div class="px-3 py-2 text-center text-[11px] text-slate-400 font-bold">${
            center ? 'يمكنك كتابة اسم القرية أو الشارع يدوياً' : 'اختر المحافظة والمركز لعرض القرى'
        }</div>`;
        return;
    }
    box.innerHTML = filtered
        .map(
            (v) =>
                `<button type="button" onclick="selectVillage(${JSON.stringify(v).replace(/"/g, '&quot;')})" class="w-full text-right px-3 py-2 text-xs font-bold hover:bg-emerald-50 dark:hover:bg-slate-800">${v}</button>`
        )
        .join('');
}

function selectVillage(v) {
    document.getElementById('reg-village').value = v;
    document.getElementById('clear-village-btn')?.classList.toggle('hidden', !v);
    document.getElementById('loc-village-menu')?.classList.add('hidden');
}

function clearVillage() {
    selectVillage('');
}

// ----------------------- Form Controls -----------------------

function populateNumberSelect(id, max = 50) {
    const el = document.getElementById(id);
    if (!el) return;
    let html = '<option value="0">0</option>';
    for (let i = 1; i <= max; i++) html += `<option value="${i}">${i}</option>`;
    el.innerHTML = html;
}

function renderJobOptions() {
    const el = document.getElementById('reg-job-title');
    if (!el) return;
    el.innerHTML = '<option value="">اختر الفئة الوظيفية...</option>' + DEFAULT_JOB_TITLES.map((j) => `<option value="${j}">${j}</option>`).join('');
}

function onTitleChange() {
    const v = document.getElementById('reg-title').value;
    document.getElementById('clear-title-btn')?.classList.toggle('hidden', !v);
}

function clearTitleSelection() {
    document.getElementById('reg-title').value = '';
    onTitleChange();
}

function onJobTitleChange() {
    const v = document.getElementById('reg-job-title').value;
    document.getElementById('clear-job-btn')?.classList.toggle('hidden', !v);
}

function clearJobTitle() {
    document.getElementById('reg-job-title').value = '';
    onJobTitleChange();
}

function toggleCategoryDropdown() {
    const menu = document.getElementById('custom-category-menu');
    const arrow = document.getElementById('custom-category-arrow');
    if (!menu) return;
    const isHidden = menu.classList.contains('hidden');
    if (isHidden) {
        renderCategoryOptions();
        menu.classList.remove('hidden');
        arrow?.classList.add('rotate-180');
    } else {
        menu.classList.add('hidden');
        arrow?.classList.remove('rotate-180');
    }
}

function renderCategoryOptions() {
    const menu = document.getElementById('custom-category-menu');
    const label = document.getElementById('custom-category-label');
    const clearBtn = document.getElementById('clear-category-btn');
    if (label) {
        label.textContent = selectedCategories.length ? selectedCategories.join('، ') : 'اختر التصنيف...';
        label.classList.toggle('text-slate-400', !selectedCategories.length);
    }
    clearBtn?.classList.toggle('hidden', !selectedCategories.length);
    if (!menu) return;

    menu.innerHTML = DEFAULT_CATEGORIES.map((cat) => {
        const checked = selectedCategories.includes(cat);
        return `
        <label class="flex items-center gap-2 px-3 py-2 hover:bg-emerald-50 dark:hover:bg-slate-800 cursor-pointer text-xs font-bold ${checked ? 'bg-emerald-50 dark:bg-emerald-900/30 text-[#1b3b17] dark:text-emerald-300' : ''}">
            <input type="checkbox" ${checked ? 'checked' : ''} onchange="toggleCategory(${JSON.stringify(cat).replace(/"/g, '&quot;')})" class="accent-[#2d5a27] w-4 h-4">
            <span>${cat}</span>
        </label>`;
    }).join('');
}

function toggleCategory(cat) {
    const idx = selectedCategories.indexOf(cat);
    if (idx >= 0) selectedCategories.splice(idx, 1);
    else selectedCategories.push(cat);
    renderCategoryOptions();
    onCategoryChange();
}

function clearCategorySelection() {
    selectedCategories = [];
    renderCategoryOptions();
    onCategoryChange();
}

function onCategoryChange() {
    const map = [
        ['company-strains-box', selectedCategories.includes('شركة إنتاج الدواجن')],
        ['chick-dist-company-extra-box', selectedCategories.includes('شركة توزيع الكتاكيت')],
        ['large-stations-extra-box', selectedCategories.includes('مربي تسمين المحطات والعنابر الكبيرة')],
        ['broiler-extra-box', selectedCategories.includes('مربي دواجن تسمين')],
        ['ages-breeder-extra-box', selectedCategories.includes('مربي دواجن أعمار')],
        ['medicine-company-extra-box', selectedCategories.includes('شركة إنتاج الأدوية')],
        ['feed-company-extra-box', selectedCategories.includes('شركة إنتاج الأعلاف')],
        ['layer-extra-box', selectedCategories.includes('مربي بياض')],
        ['vet-office-extra-box', selectedCategories.includes('مكتب بيطري')],
        [
            'office-extra-box',
            selectedCategories.includes('مكتب') ||
                selectedCategories.includes('مكتب توزيع') ||
                selectedCategories.includes('موزع / مكتب توزيع'),
        ],
        ['meat-trader-extra-box', selectedCategories.includes('تاجر لحم')],
        ['slaughter-extra-box', selectedCategories.includes('مجزر لحم')],
    ];
    map.forEach(([id, show]) => {
        document.getElementById(id)?.classList.toggle('hidden', !show);
    });
    onCompanyFieldChange();
}

function onCompanyFieldChange() {
    const checked = Array.from(document.querySelectorAll('input[name="reg-company-fields"]:checked')).map((el) => el.value);
    const rules = [
        ['company-broiler-strains-box', 'شركة إنتاج كتكوت تسمين'],
        ['company-baladi-box', 'شركة إنتاج كتكوت بلدي'],
        ['company-sasso-box', 'شركة إنتاج كتكوت ساسو'],
        ['company-muscovy-direct-box', 'شركة إنتاج بط مسكوفي'],
        ['company-muller-direct-box', 'شركة إنتاج بط مولار'],
        ['company-turkey-direct-box', 'شركة إنتاج رومي'],
        ['company-eggs-direct-box', 'شركة إنتاج بيض مائدة'],
    ];
    rules.forEach(([id, label]) => {
        document.getElementById(id)?.classList.toggle('hidden', !checked.includes(label));
    });
}

function collectExtraDetails() {
    const details = [];
    const getVals = (name) => Array.from(document.querySelectorAll(`input[name="${name}"]:checked`)).map((el) => el.value);
    if (selectedCategories.includes('شركة إنتاج الدواجن')) {
        const f = getVals('reg-company-fields');
        const st = getVals('reg-company-strains');
        const sub = getVals('reg-company-substrains');
        const ms = getVals('reg-muscovy-sub');
        const ml = getVals('reg-muller-sub');
        const tk = getVals('reg-turkey-sub');
        const eg = getVals('reg-eggs-sub');
        if (f.length) details.push('مجال الشركة: ' + f.join('، '));
        if (st.length) details.push('سلالات التسمين: ' + st.join('، '));
        if (sub.length) details.push('الأنواع الفرعية: ' + sub.join('، '));
        if (ms.length) details.push('مسكوفي: ' + ms.join('، '));
        if (ml.length) details.push('مولار: ' + ml.join('، '));
        if (tk.length) details.push('رومي: ' + tk.join('، '));
        if (eg.length) details.push('بيض مائدة: ' + eg.join('، '));
        if (document.getElementById('reg-company-is-distributor')?.checked) details.push('متاح كموزع أيضاً');
    }
    if (selectedCategories.includes('شركة توزيع الكتاكيت')) {
        details.push(
            `توزيع كتاكيت: نظام (${document.getElementById('reg-chick-dist-payment').value || '-'}) / كميات (${document.getElementById('reg-chick-dist-qty').value || '-'}) / دبابة (${document.getElementById('reg-chick-dist-dababa').value}) / جامبو (${document.getElementById('reg-chick-dist-jumbo').value})`
        );
    }
    if (selectedCategories.includes('مربي تسمين المحطات والعنابر الكبيرة')) {
        details.push(
            `محطات كبيرة: عدد (${document.getElementById('reg-stations-count').value || '-'}) / كمية (${document.getElementById('reg-stations-qty').value || '-'}) / سلالة (${document.getElementById('reg-stations-strain').value || '-'}) / نظام (${document.getElementById('reg-stations-payment').value || '-'})`
        );
    }
    if (selectedCategories.includes('مربي دواجن تسمين')) {
        details.push(
            `تسمين: عنابر (${document.getElementById('reg-barns-count').value || '-'}) / كمية (${document.getElementById('reg-broiler-qty').value || '-'}) / سلالة (${getVals('reg-preferred-strain').join('، ') || '-'})`
        );
    }
    if (selectedCategories.includes('مربي دواجن أعمار')) {
        details.push(`أعمار: عنابر (${document.getElementById('reg-ages-barns-count').value || '-'}) / كمية (${document.getElementById('reg-ages-qty').value || '-'})`);
    }
    if (selectedCategories.includes('شركة إنتاج الأدوية')) {
        const m = getVals('reg-medicine-types');
        if (m.length) details.push('أدوية: ' + m.join('، '));
    }
    if (selectedCategories.includes('شركة إنتاج الأعلاف')) {
        const fd = getVals('reg-feed-types');
        if (fd.length) details.push('أعلاف: ' + fd.join('، '));
    }
    if (selectedCategories.includes('مربي بياض')) {
        const ly = getVals('reg-layer-strains');
        if (ly.length) details.push('سلالات البياض: ' + ly.join('، '));
    }
    if (selectedCategories.includes('مكتب بيطري')) {
        const va = document.querySelector('input[name="reg-vet-activity"]:checked')?.value || '';
        if (va) details.push('مكتب بيطري: ' + va);
    }
    if (selectedCategories.includes('مكتب') || selectedCategories.includes('مكتب توزيع') || selectedCategories.includes('موزع / مكتب توزيع')) {
        details.push(`مكتب/توزيع: الدفع (${document.getElementById('reg-office-payment').value || '-'}) / الكمية (${document.getElementById('reg-office-qty').value || '-'})`);
    }
    if (selectedCategories.includes('تاجر لحم')) {
        details.push(
            `تاجر لحم: دبابة (${document.getElementById('reg-trader-dababa').value}) / جامبو (${document.getElementById('reg-trader-jumbo').value}) / الدفع (${document.getElementById('reg-trader-payment').value || '-'}) / اليومية (${document.getElementById('reg-trader-daily-qty').value || '-'})`
        );
    }
    if (selectedCategories.includes('مجزر لحم')) {
        details.push(`مجزر لحم: الدفع (${document.getElementById('reg-slaughter-payment').value || '-'}) / الطاقة (${document.getElementById('reg-slaughter-capacity').value || '-'})`);
    }
    return details;
}

// ----------------------- Permissions & My Registration Card -----------------------

function updateMyRegCard() {
    const card = document.getElementById('my-reg-card');
    const summary = document.getElementById('my-reg-summary');
    const editBtn = document.getElementById('my-reg-edit-btn');
    const lockNote = document.getElementById('my-reg-lock-note');
    const formSection = document.getElementById('registration-section');
    if (!card || !summary) return;

    if (!myRegistration) {
        card.classList.add('hidden');
        formSection?.classList.remove('hidden');
        return;
    }

    card.classList.remove('hidden');
    summary.textContent = `${myRegistration.title} ${myRegistration.full_name} — ${myRegistration.facility_name} | ${myRegistration.gov} - ${myRegistration.center} (${myRegistration.whatsapp})`;

    const canEdit = Boolean(appSettings.allow_customer_edit);
    editBtn.classList.toggle('hidden', !canEdit);
    if (!canEdit && appSettings.one_time_registration_only) {
        lockNote.textContent = 'الإدارة فعّلت التسجيل لمرة واحدة فقط وأوقفت التعديل حالياً.';
        lockNote.classList.remove('hidden');
    } else if (!canEdit) {
        lockNote.textContent = 'صلاحية تعديل البيانات متوقفة حالياً من الإدارة.';
        lockNote.classList.remove('hidden');
    } else {
        lockNote.classList.add('hidden');
    }

    if (appSettings.one_time_registration_only && !editingRegId) {
        formSection?.classList.add('hidden');
    } else {
        formSection?.classList.remove('hidden');
    }
}

function startEditMyRegistration() {
    if (!myRegistration || !appSettings.allow_customer_edit) return;
    editingRegId = myRegistration.id;
    document.getElementById('reg-title').value = myRegistration.title || '';
    onTitleChange();
    document.getElementById('reg-fullname').value = myRegistration.full_name || '';
    document.getElementById('reg-whatsapp').value = myRegistration.whatsapp || '';
    document.getElementById('reg-phone2').value = myRegistration.phone2 || '';
    document.getElementById('reg-facility').value = myRegistration.facility_name || '';
    document.getElementById('reg-job-title').value = myRegistration.job_title || '';
    onJobTitleChange();
    selectedCategories = String(myRegistration.category || '')
        .replace(/،/g, ',')
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
    renderCategoryOptions();
    onCategoryChange();
    selectGov(myRegistration.gov || '', true);
    selectCenter(myRegistration.center || '', true);
    selectVillage(myRegistration.village || '');
    document.getElementById('reg-address').value = myRegistration.address || '';
    document.getElementById('reg-notes').value = myRegistration.notes || '';

    document.getElementById('cancel-edit-btn')?.classList.remove('hidden');
    document.getElementById('submit-reg-btn').innerHTML = '<i class="fa-solid fa-floppy-disk ml-1"></i> حفظ التعديلات';
    document.getElementById('registration-section')?.classList.remove('hidden');
    document.getElementById('registration-section')?.scrollIntoView({ behavior: 'smooth' });
}

function cancelEditMode() {
    editingRegId = null;
    document.getElementById('cancel-edit-btn')?.classList.add('hidden');
    document.getElementById('submit-reg-btn').innerHTML = '<i class="fa-solid fa-paper-plane ml-1"></i> تسجيل وحفظ البيانات';
    updateMyRegCard();
}

async function submitRegistration(e) {
    e.preventDefault();
    const errBox = document.getElementById('reg-error-box');
    const okBox = document.getElementById('reg-success-box');
    errBox.classList.add('hidden');
    okBox.classList.add('hidden');

    const payload = {
        device_id: getDeviceId(),
        source: detectClientSource(),
        title: document.getElementById('reg-title').value,
        full_name: document.getElementById('reg-fullname').value.trim(),
        whatsapp: document.getElementById('reg-whatsapp').value.trim(),
        phone2: document.getElementById('reg-phone2').value.trim(),
        facility_name: document.getElementById('reg-facility').value.trim(),
        job_title: document.getElementById('reg-job-title').value,
        category: selectedCategories.join('، '),
        extra_details: collectExtraDetails(),
        gov: document.getElementById('reg-gov').value,
        center: document.getElementById('reg-center').value,
        village: document.getElementById('reg-village').value.trim(),
        address: document.getElementById('reg-address').value.trim(),
        notes: document.getElementById('reg-notes').value.trim(),
    };

    if (!payload.category) {
        errBox.textContent = 'الرجاء اختيار التصنيف';
        errBox.classList.remove('hidden');
        return;
    }
    if (!payload.gov || !payload.center) {
        errBox.textContent = 'الرجاء اختيار المحافظة والمركز / المدينة';
        errBox.classList.remove('hidden');
        return;
    }

    const btn = document.getElementById('submit-reg-btn');
    btn.disabled = true;
    try {
        const isEdit = Boolean(editingRegId);
        const url = isEdit ? `/api/registrations/${editingRegId}` : '/api/registrations';
        const method = isEdit ? 'PUT' : 'POST';
        const resp = await fetch(url, {
            method,
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload),
        });
        const data = await resp.json();
        if (!resp.ok) {
            const msg = typeof data.detail === 'string' ? data.detail : data.detail?.message || 'حدث خطأ أثناء الحفظ';
            errBox.textContent = msg;
            errBox.classList.remove('hidden');
            showToast(msg);
            return;
        }
        myRegistration = data.registration;
        editingRegId = null;
        okBox.textContent = data.message || 'تم حفظ بياناتك بنجاح!';
        okBox.classList.remove('hidden');
        showToast(okBox.textContent);
        if (!appSettings.one_time_registration_only) {
            document.getElementById('registration-form').reset();
            selectedCategories = [];
            renderCategoryOptions();
            onCategoryChange();
            clearGov();
            onTitleChange();
            onJobTitleChange();
        }
        cancelEditMode();
        updateMyRegCard();
    } catch (_) {
        errBox.textContent = 'تعذر الاتصال بالسيرفر، تأكد من الاتصال بالشبكة';
        errBox.classList.remove('hidden');
    } finally {
        btn.disabled = false;
    }
}

// ----------------------- Theme & PWA -----------------------

function toggleTheme() {
    document.documentElement.classList.toggle('dark');
    const isDark = document.documentElement.classList.contains('dark');
    document.getElementById('theme-icon').className = isDark ? 'fa-solid fa-sun text-amber-300 text-xs' : 'fa-solid fa-moon text-xs';
    localStorage.setItem('mahdi_theme', isDark ? 'dark' : 'light');
}

function triggerInstallPWA() {
    if (!deferredInstallPrompt) return;
    deferredInstallPrompt.prompt();
    deferredInstallPrompt.userChoice.finally(() => {
        deferredInstallPrompt = null;
        document.getElementById('install-pwa-bar')?.classList.add('hidden');
    });
}

window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    deferredInstallPrompt = e;
    document.getElementById('install-pwa-bar')?.classList.remove('hidden');
});

document.addEventListener('click', (e) => {
    if (!e.target.closest('#loc-gov-menu') && !e.target.closest('button[onclick*="toggleLocMenu(\'gov\')"]')) {
        document.getElementById('loc-gov-menu')?.classList.add('hidden');
    }
    if (!e.target.closest('#loc-center-menu') && !e.target.closest('button[onclick*="toggleLocMenu(\'center\')"]')) {
        document.getElementById('loc-center-menu')?.classList.add('hidden');
    }
    if (!e.target.closest('#loc-village-menu') && !e.target.closest('#reg-village')) {
        document.getElementById('loc-village-menu')?.classList.add('hidden');
    }
});

// ----------------------- Bootstrap -----------------------

async function initApp() {
    if (localStorage.getItem('mahdi_theme') === 'dark') {
        document.documentElement.classList.add('dark');
        document.getElementById('theme-icon').className = 'fa-solid fa-sun text-amber-300 text-xs';
    }
    if ('serviceWorker' in navigator) {
        navigator.serviceWorker.register('/sw.js').catch(() => {});
    }

    populateNumberSelect('reg-chick-dist-dababa', 30);
    populateNumberSelect('reg-chick-dist-jumbo', 30);
    populateNumberSelect('reg-trader-dababa', 30);
    populateNumberSelect('reg-trader-jumbo', 30);
    renderJobOptions();
    renderCategoryOptions();

    try {
        const [bootResp, locResp] = await Promise.all([
            fetch(`/api/bootstrap?device_id=${encodeURIComponent(getDeviceId())}`),
            fetch('/api/locations'),
        ]);
        if (locResp.ok) {
            locationsData = await locResp.json();
            initGovOrder();
        }
        if (bootResp.ok) {
            const data = await bootResp.json();
            renderSettings(data.settings);
            renderPrices(data.prices);
            publicNotifications = data.notifications || [];
            updateNotifBadge();
            myRegistration = data.my_registration || null;
            updateMyRegCard();
        }
    } catch (_) {
        showToast('تعذر تحميل البيانات الأولية من السيرفر');
    }

    connectWebSocket();
}

document.addEventListener('DOMContentLoaded', initApp);
