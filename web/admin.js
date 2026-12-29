/* لوحة الإدارة والديسك توب — أبلكيشن المهدي جروب للدواجن */
'use strict';

let priceItems = [];
let adminSettings = {};
let adminCustomers = [];
let adminSoundOn = true;
let adminWs = null;
let adminWsRetry = null;
let adminToastTimer = null;

function esc(v) {
    return String(v ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;');
}

function playAdminChime() {
    if (!adminSoundOn) return;
    try {
        const Ctx = window.AudioContext || window.webkitAudioContext;
        if (!Ctx) return;
        const ctx = new Ctx();
        [587, 784, 987].forEach((f, i) => {
            const o = ctx.createOscillator();
            const g = ctx.createGain();
            o.type = 'sine';
            o.frequency.value = f;
            g.gain.setValueAtTime(0.001, ctx.currentTime + i * 0.1);
            g.gain.exponentialRampToValueAtTime(0.18, ctx.currentTime + i * 0.1 + 0.02);
            g.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + i * 0.1 + 0.22);
            o.connect(g);
            g.connect(ctx.destination);
            o.start(ctx.currentTime + i * 0.1);
            o.stop(ctx.currentTime + i * 0.1 + 0.25);
        });
    } catch (_) {}
}

function toggleSound() {
    adminSoundOn = !adminSoundOn;
    const btn = document.getElementById('sound-btn');
    btn.innerHTML = adminSoundOn
        ? '<i class="fa-solid fa-volume-high ml-1"></i> الصوت مفعل'
        : '<i class="fa-solid fa-volume-xmark ml-1"></i> الصوت مكتوم';
}

function showAdminToast(title, body) {
    const el = document.getElementById('admin-toast');
    document.getElementById('admin-toast-title').textContent = title;
    document.getElementById('admin-toast-body').textContent = body;
    el.classList.remove('hidden');
    clearTimeout(adminToastTimer);
    adminToastTimer = setTimeout(() => el.classList.add('hidden'), 9000);
}

function switchTab(name) {
    document.querySelectorAll('.tab-btn').forEach((b) => {
        b.classList.toggle('active', b.dataset.tab === name);
    });
    ['prices', 'customers', 'trash', 'reports', 'settings'].forEach((t) => {
        document.getElementById(`tab-${t}`)?.classList.toggle('hidden', t !== name);
    });
    if (name === 'customers') loadCustomers();
    if (name === 'trash') loadTrash();
    if (name === 'reports') loadReports();
    if (name === 'prices') loadPriceHistory();
}

// ----------------------- Prices Editor -----------------------

function renderPriceEditor() {
    const tbody = document.getElementById('price-editor-rows');
    if (!tbody) return;
    tbody.innerHTML = priceItems
        .map(
            (item, idx) => `
        <tr class="hover:bg-slate-50">
            <td class="p-2"><input type="text" value="${esc(item.group_label)}" onchange="priceItems[${idx}].group_label=this.value" class="w-full bg-slate-50 border border-slate-300 rounded-lg px-2 py-1.5 font-bold"></td>
            <td class="p-2"><input type="text" value="${esc(item.label)}" onchange="priceItems[${idx}].label=this.value" class="w-full bg-slate-50 border border-slate-300 rounded-lg px-2 py-1.5 font-bold"></td>
            <td class="p-2"><input type="text" value="${esc(item.value)}" onchange="priceItems[${idx}].value=this.value" class="w-full bg-amber-50 border border-amber-300 rounded-lg px-2 py-1.5 font-black text-center text-[#8b0000]"></td>
            <td class="p-2"><input type="text" value="${esc(item.unit || 'ج.م')}" onchange="priceItems[${idx}].unit=this.value" class="w-20 bg-slate-50 border border-slate-300 rounded-lg px-2 py-1.5 font-bold text-center"></td>
            <td class="p-2 text-center"><button type="button" onclick="removePriceRow(${idx})" class="w-7 h-7 rounded-lg bg-rose-50 text-rose-600 border border-rose-200 hover:bg-rose-600 hover:text-white"><i class="fa-solid fa-trash-can text-[11px]"></i></button></td>
        </tr>`
        )
        .join('');
}

function addPriceRow() {
    priceItems.push({
        item_key: 'custom_' + Date.now(),
        group_key: 'custom',
        group_label: 'أسعار إضافية',
        label: 'بند جديد',
        value: '0',
        unit: 'ج.م',
        sort_order: priceItems.length + 1,
    });
    renderPriceEditor();
}

function removePriceRow(idx) {
    priceItems.splice(idx, 1);
    renderPriceEditor();
}

async function sendPrices(mode) {
    const endpoint = mode === 'announce' ? '/api/prices/announce' : '/api/prices/update';
    const payload = {
        prices: priceItems.map((p, i) => ({ ...p, sort_order: i + 1 })),
        bulletin_date: document.getElementById('p-bulletin-date').value.trim(),
        disclaimer_text: document.getElementById('p-disclaimer').value.trim(),
        note: document.getElementById('p-note').value.trim(),
    };
    try {
        const resp = await fetch(endpoint, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload),
        });
        const data = await resp.json();
        if (!resp.ok) {
            showAdminToast('خطأ في حفظ الأسعار', data.detail || 'تعذر الحفظ');
            return;
        }
        priceItems = data.prices || priceItems;
        renderPriceEditor();
        document.getElementById('p-note').value = '';
        showAdminToast(data.notification.title, data.notification.body);
        loadPriceHistory();
        loadReports();
    } catch (_) {
        showAdminToast('خطأ اتصال', 'تعذر الاتصال بالسيرفر');
    }
}

async function loadPriceHistory() {
    const resp = await fetch('/api/prices/history?limit=40');
    if (!resp.ok) return;
    const data = await resp.json();
    const box = document.getElementById('price-history-list');
    box.innerHTML = (data.history || []).length
        ? data.history
              .map((h) => {
                  const isUpdate = h.event_type === 'update';
                  return `
                <div class="rounded-xl border p-3 ${isUpdate ? 'bg-amber-50 border-amber-300' : 'bg-emerald-50 border-emerald-300'}">
                    <div class="flex items-center justify-between gap-2">
                        <span class="font-black text-xs ${isUpdate ? 'text-amber-900' : 'text-[#1b3b17]'}">${esc(h.title)}</span>
                        <span class="text-[10px] font-bold text-slate-500">${esc(h.created_at)}</span>
                    </div>
                    <div class="text-xs font-bold text-slate-800 mt-1">${esc(h.message)}</div>
                </div>`;
              })
              .join('')
        : '<div class="text-center py-6 text-slate-400 font-bold">لا توجد إعلانات أو تعديلات مسجلة بعد</div>';
}

// ----------------------- Customers -----------------------

const SOURCE_BADGES = {
    android: '<span class="bg-emerald-100 text-emerald-800 px-2 py-0.5 rounded-full font-black text-[10px]">أندرويد</span>',
    mobile: '<span class="bg-amber-100 text-amber-800 px-2 py-0.5 rounded-full font-black text-[10px]">هاتف</span>',
    web: '<span class="bg-sky-100 text-sky-800 px-2 py-0.5 rounded-full font-black text-[10px]">ويب</span>',
    desktop: '<span class="bg-slate-200 text-slate-800 px-2 py-0.5 rounded-full font-black text-[10px]">ديسك توب</span>',
};

async function loadCustomers() {
    const params = new URLSearchParams({
        search: document.getElementById('cust-search')?.value || '',
        gov: document.getElementById('cust-filter-gov')?.value || '',
        source: document.getElementById('cust-filter-source')?.value || '',
        category: document.getElementById('cust-filter-cat')?.value || '',
    });
    const resp = await fetch(`/api/registrations?${params.toString()}`);
    if (!resp.ok) return;
    const data = await resp.json();
    adminCustomers = data.registrations || [];
    const tbody = document.getElementById('customers-tbody');
    tbody.innerHTML = adminCustomers.length
        ? adminCustomers
              .map(
                  (r, i) => `
            <tr class="hover:bg-emerald-50/40">
                <td class="py-2 px-2 text-center font-bold">${i + 1}</td>
                <td class="py-2 px-2">${SOURCE_BADGES[r.source] || esc(r.source)}</td>
                <td class="py-2 px-2 font-black text-[#1b3b17]">${esc(r.title)} ${esc(r.full_name)}</td>
                <td class="py-2 px-2 font-bold">${esc(r.facility_name)}</td>
                <td class="py-2 px-2 font-bold" dir="ltr">${esc(r.whatsapp)}</td>
                <td class="py-2 px-2 text-[11px] font-bold">${esc(r.category)}</td>
                <td class="py-2 px-2 text-[11px] font-bold">${esc(r.gov)} - ${esc(r.center)}${r.village ? ' - ' + esc(r.village) : ''}</td>
                <td class="py-2 px-2 text-[10px] text-slate-500">${esc(r.created_at)}</td>
                <td class="py-2 px-2 text-center whitespace-nowrap">
                    <button type="button" onclick="viewCustomer(${r.id})" class="bg-blue-50 text-blue-700 border border-blue-200 px-2 py-1 rounded-lg text-[10px] font-black ml-1">عرض</button>
                    <button type="button" onclick="openEditCustomerModal(${r.id})" class="bg-amber-50 text-amber-800 border border-amber-300 px-2 py-1 rounded-lg text-[10px] font-black ml-1">تعديل</button>
                    <button type="button" onclick="softDeleteCustomer(${r.id})" class="bg-rose-50 text-rose-700 border border-rose-200 px-2 py-1 rounded-lg text-[10px] font-black">حذف</button>
                </td>
            </tr>`
              )
              .join('')
        : '<tr><td colspan="9" class="text-center py-8 text-slate-400 font-bold">لا توجد بيانات عملاء مطابقة</td></tr>';
}

function viewCustomer(id) {
    const r = adminCustomers.find((x) => x.id === id);
    if (!r) return;
    const body = document.getElementById('cust-details-body');
    const extras = (r.extra_details || []).map((d) => `<div class="bg-emerald-50 border border-emerald-200 rounded-lg px-2.5 py-1.5 font-bold">${esc(d)}</div>`).join('');
    body.innerHTML = `
        <div class="grid grid-cols-2 gap-2">
            <div><span class="text-slate-500 font-bold">الاسم:</span> <span class="font-black">${esc(r.title)} ${esc(r.full_name)}</span></div>
            <div><span class="text-slate-500 font-bold">المنشأة:</span> <span class="font-black">${esc(r.facility_name)}</span></div>
            <div><span class="text-slate-500 font-bold">واتساب:</span> <span class="font-black">${esc(r.whatsapp)}</span></div>
            <div><span class="text-slate-500 font-bold">هاتف آخر:</span> <span class="font-black">${esc(r.phone2 || '-')}</span></div>
            <div><span class="text-slate-500 font-bold">المصدر:</span> ${SOURCE_BADGES[r.source] || esc(r.source)}</div>
            <div><span class="text-slate-500 font-bold">الوظيفة:</span> <span class="font-black">${esc(r.job_title || '-')}</span></div>
            <div class="col-span-2"><span class="text-slate-500 font-bold">التصنيف:</span> <span class="font-black">${esc(r.category)}</span></div>
            <div class="col-span-2"><span class="text-slate-500 font-bold">الموقع:</span> <span class="font-black">${esc(r.gov)} - ${esc(r.center)}${r.village ? ' - ' + esc(r.village) : ''}</span></div>
            <div class="col-span-2"><span class="text-slate-500 font-bold">العنوان بالكامل:</span> <span class="font-black">${esc(r.address)}</span></div>
            <div class="col-span-2"><span class="text-slate-500 font-bold">ملاحظات:</span> <span class="font-bold">${esc(r.notes || '-')}</span></div>
            <div><span class="text-slate-500 font-bold">تاريخ الإضافة:</span> ${esc(r.created_at)}</div>
            <div><span class="text-slate-500 font-bold">آخر تعديل:</span> ${esc(r.updated_at)}</div>
        </div>
        ${extras ? `<div class="space-y-1.5 pt-2 border-t border-slate-100"><div class="font-black text-[#1b3b17]">تفاصيل التصنيفات الإضافية:</div>${extras}</div>` : ''}
    `;
    const m = document.getElementById('cust-details-modal');
    m.classList.remove('hidden');
    m.classList.add('flex');
}

function openEditCustomerModal(id) {
    const r = adminCustomers.find((x) => x.id === id);
    if (!r) return;
    document.getElementById('edit-cust-id').value = r.id;
    document.getElementById('edit-cust-title').value = r.title || 'الأستاذ';
    document.getElementById('edit-cust-fullname').value = r.full_name || '';
    document.getElementById('edit-cust-whatsapp').value = r.whatsapp || '';
    document.getElementById('edit-cust-phone2').value = r.phone2 || '';
    document.getElementById('edit-cust-facility').value = r.facility_name || '';
    document.getElementById('edit-cust-job').value = r.job_title || '';
    document.getElementById('edit-cust-category').value = r.category || '';
    document.getElementById('edit-cust-gov').value = r.gov || '';
    document.getElementById('edit-cust-center').value = r.center || '';
    document.getElementById('edit-cust-village').value = r.village || '';
    document.getElementById('edit-cust-address').value = r.address || '';
    document.getElementById('edit-cust-notes').value = r.notes || '';
    const m = document.getElementById('cust-edit-modal');
    m.classList.remove('hidden');
    m.classList.add('flex');
}

function closeEditCustomerModal() {
    const m = document.getElementById('cust-edit-modal');
    m.classList.add('hidden');
    m.classList.remove('flex');
}

async function saveAdminCustomerEdit(e) {
    e.preventDefault();
    const id = document.getElementById('edit-cust-id').value;
    const payload = {
        title: document.getElementById('edit-cust-title').value,
        full_name: document.getElementById('edit-cust-fullname').value.trim(),
        whatsapp: document.getElementById('edit-cust-whatsapp').value.trim(),
        phone2: document.getElementById('edit-cust-phone2').value.trim(),
        facility_name: document.getElementById('edit-cust-facility').value.trim(),
        job_title: document.getElementById('edit-cust-job').value.trim(),
        category: document.getElementById('edit-cust-category').value.trim(),
        gov: document.getElementById('edit-cust-gov').value.trim(),
        center: document.getElementById('edit-cust-center').value.trim(),
        village: document.getElementById('edit-cust-village').value.trim(),
        address: document.getElementById('edit-cust-address').value.trim(),
        notes: document.getElementById('edit-cust-notes').value.trim(),
    };
    const resp = await fetch(`/api/registrations/${id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', 'X-Mahdy-Admin': '1' },
        body: JSON.stringify(payload),
    });
    const data = await resp.json();
    if (!resp.ok) {
        showAdminToast('خطأ في التعديل', data.detail || 'تعذر حفظ التعديل');
        return;
    }
    closeEditCustomerModal();
    showAdminToast('تم تعديل بيانات العميل', `${payload.title} ${payload.full_name}`);
    loadCustomers();
    loadReports();
}

async function softDeleteCustomer(id) {
    if (!confirm('هل تريد نقل هذا العميل إلى سلة المحذوفات؟')) return;
    await fetch(`/api/registrations/${id}`, { method: 'DELETE' });
    loadCustomers();
    loadReports();
}

// ----------------------- Trash -----------------------

async function loadTrash() {
    const resp = await fetch('/api/registrations?deleted=true');
    if (!resp.ok) return;
    const data = await resp.json();
    const box = document.getElementById('trash-list-admin');
    box.innerHTML = (data.registrations || []).length
        ? data.registrations
              .map(
                  (r) => `
            <div class="bg-rose-50/60 border border-rose-200 rounded-xl p-3 flex flex-wrap items-center justify-between gap-2 text-xs">
                <div>
                    <div class="font-black text-rose-900">${esc(r.title)} ${esc(r.full_name)} — ${esc(r.facility_name)}</div>
                    <div class="text-[11px] font-bold text-slate-600">${esc(r.gov)} - ${esc(r.center)} | واتساب: ${esc(r.whatsapp)} | حُذف في: ${esc(r.deleted_at || '')}</div>
                </div>
                <div class="flex gap-1.5">
                    <button type="button" onclick="restoreCustomer(${r.id})" class="bg-emerald-600 text-white px-2.5 py-1 rounded-lg font-black text-[11px]">استعادة</button>
                    <button type="button" onclick="permDeleteCustomer(${r.id})" class="bg-rose-700 text-white px-2.5 py-1 rounded-lg font-black text-[11px]">حذف نهائي</button>
                </div>
            </div>`
              )
              .join('')
        : '<div class="text-center py-8 text-slate-400 font-bold">سلة المحذوفات فارغة</div>';
}

async function restoreCustomer(id) {
    await fetch(`/api/registrations/${id}/restore`, { method: 'POST' });
    loadTrash();
    loadReports();
}

async function permDeleteCustomer(id) {
    if (!confirm('تحذير: سيتم الحذف نهائياً ولا يمكن الاستعادة. هل أنت متأكد؟')) return;
    await fetch(`/api/registrations/${id}/permanent`, { method: 'DELETE' });
    loadTrash();
    loadReports();
}

async function emptyTrash() {
    if (!confirm('هل تريد إفراغ سلة المحذوفات نهائياً؟')) return;
    await fetch('/api/registrations/empty-trash', { method: 'POST' });
    loadTrash();
    loadReports();
}

// ----------------------- Reports -----------------------

function renderBars(elId, rows, colorClass = 'bg-[#2d5a27]') {
    const box = document.getElementById(elId);
    if (!box) return;
    if (!rows || !rows.length) {
        box.innerHTML = '<div class="text-xs text-slate-400 font-bold py-4 text-center">لا توجد بيانات كافية بعد</div>';
        return;
    }
    const max = Math.max(...rows.map((r) => r.count), 1);
    box.innerHTML = rows
        .map(
            (r) => `
        <div class="space-y-1">
            <div class="flex justify-between text-xs font-bold">
                <span class="truncate">${esc(r.label)}</span>
                <span class="font-black text-[#1b3b17]">${r.count}</span>
            </div>
            <div class="h-2.5 bg-slate-100 rounded-full overflow-hidden">
                <div class="h-full ${colorClass} rounded-full" style="width:${Math.max(4, (r.count / max) * 100)}%"></div>
            </div>
        </div>`
        )
        .join('');
}

function applyReports(rep) {
    if (!rep) return;
    document.getElementById('kpi-active').textContent = rep.total_active ?? 0;
    document.getElementById('kpi-today').textContent = rep.today_count ?? 0;
    document.getElementById('kpi-price-changes').textContent = rep.price_changes_count ?? 0;
    document.getElementById('kpi-trash').textContent = rep.total_trash ?? 0;

    const badge = document.getElementById('admin-notif-badge');
    const unread = rep.unread_admin_notifications || 0;
    badge.textContent = unread;
    badge.classList.toggle('hidden', unread <= 0);

    const srcLabels = { android: 'تطبيق أندرويد', mobile: 'هاتف', web: 'ويب', desktop: 'ديسك توب' };
    renderBars(
        'rep-source',
        (rep.by_source || []).map((x) => ({ label: srcLabels[x.label] || x.label, count: x.count })),
        'bg-amber-500'
    );
    renderBars('rep-gov', rep.by_gov, 'bg-[#2d5a27]');
    renderBars('rep-category', rep.by_category, 'bg-sky-600');
    renderBars('rep-center', rep.by_center, 'bg-[#8b0000]');
}

async function loadReports() {
    const resp = await fetch('/api/reports');
    if (resp.ok) applyReports(await resp.json());
}

// ----------------------- Settings -----------------------

function applySettings(s) {
    adminSettings = { ...adminSettings, ...s };
    document.getElementById('p-bulletin-date').value = s.bulletin_date || '';
    document.getElementById('p-disclaimer').value = s.disclaimer_text || '';
    document.getElementById('set-one-time').checked = Boolean(s.one_time_registration_only);
    document.getElementById('set-allow-edit').checked = Boolean(s.allow_customer_edit);
    document.getElementById('set-app-title').value = s.app_title || '';
    document.getElementById('set-form-heading').value = s.form_heading || '';
    document.getElementById('set-external-url').value = s.external_url || '';
}

async function saveSettings() {
    const payload = {
        one_time_registration_only: document.getElementById('set-one-time').checked,
        allow_customer_edit: document.getElementById('set-allow-edit').checked,
        app_title: document.getElementById('set-app-title').value.trim(),
        form_heading: document.getElementById('set-form-heading').value.trim(),
        external_url: document.getElementById('set-external-url').value.trim(),
    };
    const resp = await fetch('/api/settings', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
    });
    if (resp.ok) {
        const data = await resp.json();
        applySettings(data.settings);
        showAdminToast('تم حفظ الإعدادات', 'تم تطبيق الصلاحيات والإعدادات فوراً على جميع الهواتف والمتصفحات.');
    }
}

function copyText(id) {
    const el = document.getElementById(id);
    if (!el) return;
    el.select();
    document.execCommand('copy');
    showAdminToast('تم النسخ', el.value);
}

// ----------------------- Notifications Drawer -----------------------

async function openAdminNotifs() {
    const resp = await fetch('/api/notifications/admin?limit=50');
    if (resp.ok) {
        const data = await resp.json();
        const list = document.getElementById('admin-notifs-list');
        list.innerHTML = (data.notifications || []).length
            ? data.notifications
                  .map(
                      (n) => `
                <div class="rounded-xl border p-3 ${n.is_read ? 'bg-slate-50 border-slate-200' : 'bg-amber-50 border-amber-300'}">
                    <div class="font-black text-[#1b3b17]">${esc(n.title)}</div>
                    <div class="font-bold text-slate-700 mt-0.5">${esc(n.body)}</div>
                    <div class="text-[10px] text-slate-500 mt-1">${esc(n.created_at)}</div>
                </div>`
                  )
                  .join('')
            : '<div class="text-center py-8 text-slate-400 font-bold">لا توجد إشعارات بعد</div>';
    }
    const m = document.getElementById('admin-notifs-modal');
    m.classList.remove('hidden');
    m.classList.add('flex');
    await fetch('/api/notifications/admin/read', { method: 'POST' });
    loadReports();
}

// ----------------------- WebSocket -----------------------

function connectAdminWs() {
    clearTimeout(adminWsRetry);
    const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    try {
        adminWs = new WebSocket(`${proto}//${window.location.host}/ws/admin`);
    } catch (_) {
        adminWsRetry = setTimeout(connectAdminWs, 3000);
        return;
    }

    adminWs.onopen = () => {
        document.getElementById('admin-ws-label').textContent = 'متصل مباشر';
        document.getElementById('admin-ws-dot').className = 'w-2 h-2 rounded-full bg-emerald-400 live-dot';
        adminWs._ping = setInterval(() => {
            if (adminWs && adminWs.readyState === WebSocket.OPEN) adminWs.send('ping');
        }, 25000);
    };

    adminWs.onmessage = (ev) => {
        if (ev.data === 'pong') return;
        try {
            const msg = JSON.parse(ev.data);
            if (msg.type === 'connected') {
                if (msg.reports) applyReports(msg.reports);
                if (msg.settings) applySettings(msg.settings);
                if (msg.prices) {
                    priceItems = msg.prices;
                    renderPriceEditor();
                }
            } else if (msg.type === 'customer_event') {
                if (msg.reports) applyReports(msg.reports);
                if (msg.notification) {
                    playAdminChime();
                    showAdminToast(msg.notification.title, msg.notification.body);
                }
                if (!document.getElementById('tab-customers').classList.contains('hidden')) loadCustomers();
            } else if (msg.type === 'customer_refresh') {
                if (msg.reports) applyReports(msg.reports);
                if (!document.getElementById('tab-customers').classList.contains('hidden')) loadCustomers();
            } else if (msg.type === 'price_event') {
                if (msg.prices) {
                    priceItems = msg.prices;
                    renderPriceEditor();
                }
                if (msg.settings) applySettings(msg.settings);
                loadReports();
                loadPriceHistory();
            }
        } catch (_) {}
    };

    adminWs.onclose = () => {
        document.getElementById('admin-ws-label').textContent = 'إعادة الاتصال...';
        document.getElementById('admin-ws-dot').className = 'w-2 h-2 rounded-full bg-amber-400';
        if (adminWs && adminWs._ping) clearInterval(adminWs._ping);
        adminWsRetry = setTimeout(connectAdminWs, 3000);
    };
}

// ----------------------- Init -----------------------

async function initAdmin() {
    const [healthResp, pricesResp, locResp] = await Promise.all([
        fetch('/api/health'),
        fetch('/api/prices'),
        fetch('/api/locations'),
    ]);
    if (healthResp.ok) {
        const h = await healthResp.json();
        document.getElementById('lan-url-display').value = h.lan_url || '';
    }
    if (pricesResp.ok) {
        const p = await pricesResp.json();
        priceItems = p.prices || [];
        renderPriceEditor();
        applySettings(p.settings || {});
    }
    if (locResp.ok) {
        const locs = await locResp.json();
        const sel = document.getElementById('cust-filter-gov');
        Object.keys(locs).forEach((g) => {
            const opt = document.createElement('option');
            opt.value = g;
            opt.textContent = g;
            sel.appendChild(opt);
        });
    }
    await Promise.all([loadReports(), loadPriceHistory(), loadCustomers()]);
    connectAdminWs();
}

document.addEventListener('DOMContentLoaded', initAdmin);
