let cart = new Map();
let products = [];
let transactions = [];
let salesChart = null;
let isProductModalOpen = false;

// Enterprise State
let currentUser = JSON.parse(localStorage.getItem('pos_user')) || null;
let currentCustomer = null;
let currentVoucher = null;
let systemSettings = {
  point_rate: 10000,
  tier_silver: 500,
  tier_gold: 2000
};

// Pagination state
let invPage = 1;
const invLimit = 8;
let transPage = 1;
const transLimit = 6;

// --- Elements ---
const cartItemsContainer = document.getElementById('cart-items');
const subtotalEl = document.getElementById('subtotal');
const totalAmountEl = document.getElementById('total-amount');
const posSearch = document.getElementById('pos-search');
const searchResults = document.getElementById('search-results');
const toastContainer = document.getElementById('toast-container');

document.addEventListener('DOMContentLoaded', () => {
  if (!currentUser) {
    showLogin();
  } else {
    initApp();
  }
  setupAuthListeners();

  // Close search results on click outside
  window.addEventListener('click', (e) => {
    if (searchResults && !searchResults.contains(e.target) && e.target !== posSearch) {
      searchResults.classList.remove('active');
    }
    // Close customer modal on click outside
    if (e.target === document.getElementById('customer-modal')) {
      document.getElementById('customer-modal').classList.remove('active');
    }
  });
});

// --- AUTH & INIT ---
function showLogin() {
  document.getElementById('login-screen').style.display = 'flex';
  document.getElementById('app-layout').style.display = 'none';
}

async function initApp() {
  document.getElementById('login-screen').style.display = 'none';
  document.getElementById('app-layout').style.display = 'flex';

  // Update Profile UI
  document.getElementById('current-user-name').textContent = currentUser.full_name;
  document.getElementById('current-user-role').textContent = currentUser.role === 'admin' ? 'Quản lý' : 'Thu ngân';

  // Role-based UI
  document.querySelectorAll('.admin-only').forEach(el => {
    el.style.display = currentUser.role === 'admin' ? 'flex' : 'none';
  });

  setupNavigation();
  setupSSE();
  fetchInventory();
  fetchSettings();
  initCharts();
  switchView('pos-view');
  setupFilters();
  setupAdminListeners();
}

function setupAuthListeners() {
  document.getElementById('login-btn').addEventListener('click', async () => {
    const username = document.getElementById('login-user').value;
    const password = document.getElementById('login-pass').value;
    try {
      const res = await fetch('/api/v1/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username, password })
      });
      if (res.ok) {
        currentUser = await res.json();
        localStorage.setItem('pos_user', JSON.stringify(currentUser));
        initApp();
      } else {
        showToast('Tài khoản hoặc mật khẩu không đúng', 'error');
      }
    } catch (err) { showToast('Lỗi kết nối server', 'error'); }
  });

  document.getElementById('logout-btn').addEventListener('click', () => {
    localStorage.removeItem('pos_user');
    location.reload();
  });

  document.getElementById('customer-mode-btn').addEventListener('click', async () => {
    const phone = await showPrompt('Nhập số điện thoại khách hàng (Ví dụ: 0912345678):', 'Tra cứu khách hàng', '091...');
    if (phone) loginAsCustomer(phone);
  });
}

// --- CUSTOMER PORTAL ---
async function loginAsCustomer(phone) {
  try {
    const res = await fetch(`/api/v1/customers/${phone}`);
    if (res.ok) {
      const customer = await res.json();
      
      // Hide all main app elements and show portal
      document.getElementById('login-screen').style.display = 'none';
      const sidebar = document.getElementById('main-sidebar');
      const appLayout = document.querySelector('.app-layout');
      
      if (sidebar) sidebar.style.display = 'none';
      if (appLayout) appLayout.style.display = 'block'; 
      
      document.querySelectorAll('.view').forEach(v => v.classList.remove('active'));
      const portalView = document.getElementById('customer-portal-view');
      portalView.classList.add('active');
      portalView.style.display = 'block';
      
      renderCustomerPortal(customer);
    } else {
      showToast('Không tìm thấy khách hàng!', 'error');
    }
  } catch (err) { showToast('Lỗi tra cứu', 'error'); }
}

async function renderCustomerPortal(customer) {
  document.getElementById('portal-name').textContent = customer.full_name;
  document.getElementById('portal-phone').textContent = customer.phone;
  document.getElementById('portal-points').textContent = customer.points;
  
  const badge = document.getElementById('portal-tier');
  badge.textContent = `Hạng ${customer.tier}`;
  badge.className = `tier-badge tier-${customer.tier === 'Vàng' ? 'gold' : (customer.tier === 'Bạc' ? 'silver' : 'bronze')}`;

  // Identity button (Portal has one by default)
  const memberCard = document.getElementById('member-card-box');
  if (memberCard) {
    memberCard.style.cursor = 'pointer';
    memberCard.onclick = () => showIdentityBarcode(customer.phone, null);
  }

  // Load History
  try {
    const hRes = await fetch(`/api/v1/customers/${customer.phone}/history`);
    const history = await hRes.json();
    document.getElementById('portal-history-list').innerHTML = history.length > 0 ? history.map(t => `
      <div class="receipt-card">
        <div class="receipt-header">
          <div class="receipt-id-tag">#${t.id}</div>
          <div class="receipt-date">${new Date(t.created_at).toLocaleDateString()}</div>
        </div>
        <div class="receipt-body">
          <div class="receipt-total">${formatCurrency(t.total_amount)}</div>
        </div>
      </div>
    `).join('') : '<p style="text-align:center; color:var(--text-muted); padding:2rem;">Chưa có giao dịch nào</p>';
  } catch(e) {}

  // Load Vouchers
  try {
    const vRes = await fetch('/api/v1/vouchers');
    const allVouchers = await vRes.json();
    const activeVouchers = Array.isArray(allVouchers) ? allVouchers.filter(v => v.status === 'active' && v.used_count < v.total_limit) : [];
    
    document.getElementById('portal-voucher-list').innerHTML = activeVouchers.length > 0 ? activeVouchers.map(v => `
      <div class="voucher-item">
        <div class="v-icon"><i class="fa-solid fa-ticket"></i></div>
        <div class="v-info">
          <h4 style="margin:0;">${v.type === 'percent' ? 'Giảm ' + v.value + '%' : 'Giảm ' + formatCurrency(v.value)}</h4>
          <p style="margin:0;">Đơn từ ${formatCurrency(v.min_spend)}</p>
        </div>
        <button class="v-btn-use" onclick="showIdentityBarcode('${customer.phone}', '${v.id}')">DÙNG NGAY</button>
      </div>
    `).join('') : '<p style="text-align:center; color:var(--text-muted); grid-column: 1/-1; padding:2rem;">Hiện không có ưu đãi nào</p>';
  } catch(e) {}
}

window.showIdentityBarcode = (phone, voucherId) => {
  const modal = document.getElementById('identity-modal');
  // Numeric-only format: [Phone(10)][VoucherID(optional)]
  const code = voucherId ? `${phone}${voucherId}` : `${phone}`;
  const title = voucherId ? 'Mã ưu đãi (Số)' : 'Mã thành viên (Số)';
  const msg = voucherId ? `Quét để áp dụng voucher & tích điểm` : 'Quét để tích điểm & xác nhận danh tính';
  
  if (modal) {
    document.getElementById('id-modal-title').textContent = title;
    document.getElementById('id-modal-msg').textContent = msg;
    document.getElementById('identity-text').textContent = code;
    modal.classList.add('active');
    
    setTimeout(() => {
      if (typeof JsBarcode !== 'undefined') {
        JsBarcode("#identity-barcode", code, {
          format: "CODE128", // Industrial standard for numeric/alphanumeric
          width: 2.5, // Make it wider for easier scanning
          height: 100,
          displayValue: true, // Show numbers below
          fontSize: 20,
          lineColor: "#000" // Traditional black for best contrast
        });
      }
    }, 100);
  }
};

// --- NAVIGATION ---
function setupNavigation() {
  document.querySelectorAll('.nav-item').forEach(item => {
    item.addEventListener('click', (e) => {
      e.preventDefault();
      const viewId = item.getAttribute('data-view');
      switchView(viewId);
      document.querySelectorAll('.nav-item').forEach(i => i.classList.remove('active'));
      item.classList.add('active');
    });
  });
}

function switchView(viewId) {
  document.querySelectorAll('.view').forEach(view => view.classList.remove('active'));
  const activeView = document.getElementById(viewId);
  if (activeView) activeView.classList.add('active');
  
  if (viewId === 'inventory-view') fetchInventory();
  if (viewId === 'transactions-view') fetchTransactions();
  if (viewId === 'dashboard-view') fetchStats();
  if (viewId === 'voucher-view') fetchVouchers();
  if (viewId === 'settings-view') fetchSettings();
}

function formatCurrency(amount) {
  return new Intl.NumberFormat('vi-VN').format(amount) + ' đ';
}

// --- POS LOGIC (Enterprise) ---
const modeToggle = document.getElementById('mode-toggle');

posSearch.addEventListener('input', (e) => {
  const q = e.target.value.trim();
  if (q.length < 2) { searchResults.innerHTML = ''; searchResults.classList.remove('active'); return; }
  
  if (q.startsWith('0') && q.length === 10) {
    lookupCustomer(q);
    return;
  }

  clearTimeout(window.searchTimer);
  window.searchTimer = setTimeout(async () => {
    const res = await fetch(`/api/v1/products/search?q=${q}`);
    const items = await res.json();
    renderSearchResults(items);
  }, 300);
});

async function lookupCustomer(phone) {
  try {
    const res = await fetch(`/api/v1/customers/${phone}`);
    if (res.ok) {
      currentCustomer = await res.json();
      updateCustomerTag();
      posSearch.value = '';
      searchResults.classList.remove('active');
      showToast(`Đã nhận diện: ${currentCustomer.full_name}`);
    } else {
      // If not found, suggest adding new
      renderSearchResults([], phone);
    }
  } catch (err) {}
}

function updateCustomerTag() {
  const tag = document.getElementById('current-customer-tag');
  if (currentCustomer) {
    document.getElementById('tag-cust-name').textContent = currentCustomer.full_name;
    document.getElementById('tag-cust-phone').textContent = currentCustomer.phone;
    document.getElementById('tag-cust-points').textContent = currentCustomer.points;
    document.getElementById('tag-cust-tier').textContent = `Hạng ${currentCustomer.tier}`;
    tag.style.display = 'flex';
  } else {
    tag.style.display = 'none';
  }
  updateTotal();
}

window.clearCustomer = () => { 
  currentCustomer = null; 
  currentVoucher = null; // Reset voucher too when clearing customer
  updateCustomerTag(); 
};

function renderSearchResults(items, phoneQuery = null) {
  let html = items.map(item => `
    <div class="search-item" onclick="selectSearchItem('${item.barcode}')">
      <img src="${item.image_url || 'https://via.placeholder.com/50'}" alt="">
      <div class="search-item-info">
        <div class="search-item-name">${item.name}</div>
        <div class="search-item-meta">${item.barcode} • <strong>${formatCurrency(item.price)}</strong> • Kho: ${item.stock}</div>
      </div>
    </div>
  `).join('');

  // Nếu là SĐT mà không tìm thấy khách, hoặc muốn luôn hiện nút thêm mới
  if (phoneQuery || (posSearch.value.startsWith('0') && posSearch.value.length >= 3)) {
    const phone = phoneQuery || posSearch.value;
    html += `
      <div class="search-item add-new-btn" onclick="openAddCustomer('${phone}')" style="background: var(--bg-main); border-top: 1px dashed var(--border);">
        <div class="search-item-info" style="display:flex; align-items:center; gap:1rem; color:var(--primary); font-weight:600;">
          <i class="fa-solid fa-user-plus"></i> Thêm khách hàng mới: ${phone}
        </div>
      </div>
    `;
  }

  searchResults.innerHTML = html || '<div style="padding:1.5rem; text-align:center; color:var(--text-muted);">Không tìm thấy kết quả</div>';
  searchResults.classList.add('active');
}

window.selectSearchItem = (barcode) => {
  const p = products.find(prod => prod.barcode === barcode);
  if (p) {
    if (modeToggle.checked) showPriceCheck(p);
    else addToCart(p);
    posSearch.value = ''; searchResults.innerHTML = ''; searchResults.classList.remove('active');
  }
};

function showPriceCheck(p) {
  const modal = document.createElement('div');
  modal.className = 'modal active';
  modal.innerHTML = `
    <div class="modal-content" style="text-align:center; max-width:400px;">
      <h2 style="color:var(--primary); margin-bottom:1rem;">THÔNG TIN SẢN PHẨM</h2>
      <img src="${p.image_url || 'https://via.placeholder.com/150'}" style="width:150px; height:150px; object-fit:cover; border-radius:20px; margin-bottom:1rem;">
      <h3 style="font-size:1.5rem; margin-bottom:0.5rem;">${p.name}</h3>
      <div style="font-size:2rem; font-weight:900; color:var(--primary); margin-bottom:1rem;">${formatCurrency(p.price)}</div>
      <div style="background:#f1f5f9; padding:1rem; border-radius:12px; margin-bottom:1.5rem;">
        Tồn kho: <strong>${p.stock}</strong> ${p.unit || 'Cái'}
      </div>
      <button class="btn-primary" onclick="this.closest('.modal').remove()">ĐÓNG</button>
    </div>
  `;
  document.body.appendChild(modal);
}

function addToCart(product) {
  if (product.stock <= 0) return showToast('Sản phẩm đã hết hàng!', 'error');
  const inCart = cart.has(product.barcode) ? cart.get(product.barcode).qty : 0;
  if (inCart + 1 > product.stock) return showToast('Vượt quá tồn kho!', 'warning');

  if (cart.has(product.barcode)) cart.get(product.barcode).qty++;
  else cart.set(product.barcode, { ...product, qty: 1 });
  renderCart();
}

function renderCart() {
  if (cart.size === 0) {
    cartItemsContainer.innerHTML = `<div class="empty-cart"><i class="fa-solid fa-basket-shopping"></i><p>Quét mã hoặc tìm kiếm để bắt đầu...</p></div>`;
    updateTotal(); return;
  }
  cartItemsContainer.innerHTML = Array.from(cart.values()).map(item => `
    <div class="cart-item cart-grid-layout">
      <div class="item-name">${item.name}</div>
      <div class="qty-controls"><input type="number" class="qty-input" value="${item.qty}" onchange="manualQty('${item.barcode}', this.value)"></div>
      <div>${formatCurrency(item.price)}</div>
      <div class="item-total" style="font-weight:800; color:var(--primary)">${formatCurrency(item.price * item.qty)}</div>
      <button class="delete-btn" onclick="removeFromCart('${item.barcode}')"><i class="fa-solid fa-trash-alt"></i></button>
    </div>
  `).join('');
  updateTotal();
}

window.manualQty = (barcode, value) => {
  const item = cart.get(barcode);
  const q = parseInt(value);
  if (isNaN(q) || q <= 0) cart.delete(barcode);
  else if (q > item.stock) showToast('Kho không đủ!', 'warning');
  else item.qty = q;
  renderCart();
};

window.removeFromCart = (barcode) => { cart.delete(barcode); renderCart(); };

function updateTotal() {
  let subtotal = Array.from(cart.values()).reduce((sum, i) => sum + (i.price * i.qty), 0);
  let totalDiscount = 0;

  // 1. Loyalty Discount
  if (currentCustomer) {
    let rate = 0;
    if (currentCustomer.tier === 'Vàng') rate = 0.05;
    else if (currentCustomer.tier === 'Bạc') rate = 0.02;
    
    if (rate > 0) {
      const lDisc = subtotal * rate;
      totalDiscount += lDisc;
      document.getElementById('loyalty-row').style.display = 'flex';
      document.getElementById('tag-tier-name').textContent = currentCustomer.tier;
      document.getElementById('loyalty-discount').textContent = '-' + formatCurrency(lDisc);
    } else {
      document.getElementById('loyalty-row').style.display = 'none';
    }
  } else {
    document.getElementById('loyalty-row').style.display = 'none';
  }

  // 2. Voucher Discount
  if (currentVoucher) {
    if (subtotal >= currentVoucher.min_spend) {
      let vDisc = currentVoucher.type === 'percent' ? (subtotal * currentVoucher.value / 100) : currentVoucher.value;
      
      // Apply max discount cap for percent type
      if (currentVoucher.type === 'percent' && currentVoucher.max_discount && vDisc > currentVoucher.max_discount) {
        vDisc = currentVoucher.max_discount;
      }

      totalDiscount += vDisc;
      document.getElementById('voucher-row').style.display = 'flex';
      document.getElementById('tag-voucher-code').textContent = currentVoucher.code;
      document.getElementById('voucher-discount').textContent = '-' + formatCurrency(vDisc);
    } else {
      // Don't reset to null, just hide and warn if it was JUST scanned
      document.getElementById('voucher-row').style.display = 'none';
      // Optional: show info why not applied
    }
  } else {
    document.getElementById('voucher-row').style.display = 'none';
  }

  subtotalEl.textContent = formatCurrency(subtotal);
  totalAmountEl.textContent = formatCurrency(subtotal - totalDiscount);
}

document.getElementById('checkout-btn').addEventListener('click', async () => {
  if (cart.size === 0) return showToast('Giỏ hàng trống!', 'warning');
  
  let subtotal = Array.from(cart.values()).reduce((sum, i) => sum + (i.price * i.qty), 0);
  let totalDiscount = 0;

  if (currentCustomer) {
    if (currentCustomer.tier === 'Vàng') totalDiscount += subtotal * 0.05;
    else if (currentCustomer.tier === 'Bạc') totalDiscount += subtotal * 0.02;
  }
  if (currentVoucher && subtotal >= currentVoucher.min_spend) {
    totalDiscount += currentVoucher.type === 'percent' ? (subtotal * currentVoucher.value / 100) : currentVoucher.value;
  }

  const finalTotal = subtotal - totalDiscount;

  // Show Payment Modal with QR
  const paymentModal = document.getElementById('payment-modal');
  document.getElementById('payment-total').textContent = formatCurrency(finalTotal);
  document.getElementById('payment-qr').src = `https://api.qrserver.com/v1/create-qr-code/?size=250x250&data=PAYMENT_ID_${Date.now()}`;
  paymentModal.classList.add('active');

  // Add click listener to confirm button inside modal
  const confirmBtn = document.getElementById('confirm-payment-btn');
  const newConfirmBtn = confirmBtn.cloneNode(true);
  confirmBtn.parentNode.replaceChild(newConfirmBtn, confirmBtn);
  
  newConfirmBtn.addEventListener('click', async () => {
    const data = {
      items: Array.from(cart.values()).map(i => ({ barcode: i.barcode, qty: i.qty, price: i.price })),
      total_amount: finalTotal,
      customer_id: currentCustomer?.id || null,
      voucher_code: currentVoucher?.code || null,
      discount_amount: totalDiscount,
      cashier_id: currentUser.id
    };

    try {
      const res = await fetch('/api/v1/checkout', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(data)
      });
      if (res.ok) {
        showToast('Thanh toán thành công!');
        paymentModal.classList.remove('active');
        cart.clear(); currentCustomer = null; currentVoucher = null;
        updateCustomerTag(); renderCart(); fetchInventory(); fetchStats();
      } else {
        const err = await res.json(); showToast(err.error, 'error');
      }
    } catch (err) { showToast('Lỗi thanh toán', 'error'); }
  });
});

// --- MANAGEMENT ---
async function fetchInventory() {
  const res = await fetch('/api/v1/products');
  products = await res.json();
  renderInventory();
}

function renderInventory() {
  const searchQ = document.getElementById('inv-search').value.toLowerCase();
  const catF = document.getElementById('inv-filter-category').value;
  const stockF = document.getElementById('inv-filter-stock').value;
  const sortF = document.getElementById('inv-filter-sort').value;

  let filtered = products.filter(p => {
    const matchesSearch = p.name.toLowerCase().includes(searchQ) || p.barcode.includes(searchQ);
    const matchesCat = catF === 'all' || p.category === catF;
    let matchesStock = true;
    if (stockF === 'low') matchesStock = p.stock > 0 && p.stock <= (p.min_stock || 5);
    else if (stockF === 'out') matchesStock = p.stock <= 0;
    else if (stockF === 'instock') matchesStock = p.stock > 0;
    
    return matchesSearch && matchesCat && matchesStock;
  });

  // Sort
  if (sortF === 'price-asc') filtered.sort((a, b) => a.price - b.price);
  else if (sortF === 'price-desc') filtered.sort((a, b) => b.price - a.price);
  else filtered.sort((a, b) => new Date(b.created_at || 0) - new Date(a.created_at || 0));

  const grid = document.getElementById('inventory-grid');
  const start = (invPage - 1) * invLimit;
  const pageItems = filtered.slice(start, start + invLimit);
  
  grid.innerHTML = pageItems.length ? pageItems.map(p => `
    <div class="product-card">
      <div class="card-img-wrapper">
        <img src="${p.image_url || 'https://images.unsplash.com/photo-1542838132-92c53300491e?w=400'}" 
             class="card-img" 
             onerror="this.onerror=null; this.src='https://images.unsplash.com/photo-1506617424471-38398a7b3333?w=400&q=80'">
      </div>
      <div class="card-actions">
        <button class="btn-circle" onclick="editProduct('${p.barcode}')"><i class="fa-solid fa-pen"></i></button>
        <button class="btn-circle" style="color:var(--danger)" onclick="deleteProduct('${p.barcode}')"><i class="fa-solid fa-trash"></i></button>
      </div>
      <div class="card-body">
        <span class="card-category">${p.category}</span>
        <div class="card-name">${p.name}</div>
        <div class="card-footer">
          <div class="card-price">${formatCurrency(p.price)}</div>
          <div class="card-stock">Kho: <strong>${p.stock}</strong> ${p.unit || ''}</div>
        </div>
      </div>
    </div>
  `).join('') : '<div class="empty-cart" style="grid-column: 1/-1;"><i class="fa-solid fa-box-open"></i> Không tìm thấy sản phẩm</div>';
  
  renderPagination('inv_pagination', Math.ceil(filtered.length / invLimit), invPage, p => { invPage = p; renderInventory(); });
}

function setupFilters() {
  document.getElementById('inv-search')?.addEventListener('input', () => { invPage = 1; renderInventory(); });
  document.getElementById('inv-filter-category')?.addEventListener('change', () => { invPage = 1; renderInventory(); });
  document.getElementById('inv-filter-stock')?.addEventListener('change', () => { invPage = 1; renderInventory(); });
  document.getElementById('inv-filter-sort')?.addEventListener('change', () => { invPage = 1; renderInventory(); });
  
  document.getElementById('btn-reset-filter')?.addEventListener('click', () => {
    document.getElementById('inv-search').value = '';
    document.getElementById('inv-filter-category').value = 'all';
    document.getElementById('inv-filter-stock').value = 'all';
    document.getElementById('inv-filter-sort').value = 'newest';
    invPage = 1;
    renderInventory();
    showToast('Đã làm mới bộ lọc');
  });

  document.getElementById('trans-search')?.addEventListener('input', () => { transPage = 1; renderTransactions(); });
  document.getElementById('stats-filter')?.addEventListener('change', fetchStats);
}

// --- MODAL LOGIC ---
const productModal = document.getElementById('product-modal');
const productForm = document.getElementById('product-form');

document.getElementById('open-add-modal')?.addEventListener('click', () => {
  productForm.reset();
  document.getElementById('form-barcode').disabled = false;
  document.getElementById('modal-title').textContent = 'Thêm sản phẩm mới';
  isProductModalOpen = true;
  productModal.classList.add('active');
});

document.getElementById('close-modal')?.addEventListener('click', () => {
  productModal.classList.remove('active');
  isProductModalOpen = false;
});

// Close on outside click
window.addEventListener('click', (e) => {
  if (e.target === productModal) {
    productModal.classList.remove('active');
    isProductModalOpen = false;
  }
});

productForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  const formData = {
    barcode: document.getElementById('form-barcode').value,
    name: document.getElementById('form-name').value,
    price: parseInt(document.getElementById('form-price').value),
    stock: parseInt(document.getElementById('form-stock').value),
    category: document.getElementById('form-category').value,
    unit: document.getElementById('form-unit').value,
    min_stock: parseInt(document.getElementById('form-min-stock').value),
    image_url: document.getElementById('form-image').value
  };

  try {
    const res = await fetch('/api/v1/products', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(formData)
    });
    if (res.ok) {
      showToast('Đã lưu sản phẩm thành công!');
      productModal.classList.remove('active');
      fetchInventory();
    } else {
      const err = await res.json();
      showToast(err.error, 'error');
    }
  } catch (err) { showToast('Lỗi khi lưu sản phẩm', 'error'); }
});

let voucherTab = 'active';
async function fetchVouchers() {
  const res = await fetch('/api/v1/vouchers');
  const vouchers = await res.json();
  if (!Array.isArray(vouchers)) {
    console.error('Expected array of vouchers, got:', vouchers);
    return;
  }
  renderVouchers(vouchers);
  
  // Update stats
  const activeCount = vouchers.filter(v => v.status === 'active').length;
  document.getElementById('v-stat-active-count').textContent = activeCount;
}

function renderVouchers(vouchers) {
  const grid = document.getElementById('voucher-grid');
  
  const filtered = vouchers.filter(v => {
    if (voucherTab === 'active') return v.status === 'active';
    return v.status !== 'active';
  });

  grid.innerHTML = filtered.map(v => {
    const usagePercent = Math.min(100, (v.used_count / v.total_limit) * 100);
    const isExhausted = v.status === 'exhausted' || v.used_count >= v.total_limit;
    
    return `
      <div class="voucher-card ${v.type} ${isExhausted ? 'exhausted' : ''}">
        <div class="v-card-left">
          <div class="v-value">${v.type === 'percent' ? v.value + '%' : formatCurrency(v.value).replace(' đ', '')}</div>
          <div class="v-type">${v.type === 'percent' ? 'Giảm giá %' : 'Giảm tiền mặt'}</div>
        </div>
        <div class="v-card-right">
          <div>
            <div class="v-title">${v.title || 'Mã giảm giá'}</div>
            <div class="v-code-tag">${v.code}</div>
            <div class="v-meta">Tối thiểu ${formatCurrency(v.min_spend)}</div>
          </div>
          
          <div class="v-usage-container">
            <div class="v-usage-label">
              <span>Đã dùng ${v.used_count}/${v.total_limit}</span>
              <span>${usagePercent.toFixed(0)}%</span>
            </div>
            <div class="v-progress-bg">
              <div class="v-progress-bar" style="width: ${usagePercent}%"></div>
            </div>
          </div>
        </div>
        
        <div class="v-actions">
          <button class="v-btn-icon" title="Chỉnh sửa / Gia hạn" onclick="editVoucher('${v.code}')"><i class="fa-solid fa-pen"></i></button>
          ${v.status === 'active' ? 
            `<button class="v-btn-icon" title="Tạm dừng" onclick="toggleVoucherStatus('${v.code}', 'disabled')"><i class="fa-solid fa-pause"></i></button>` :
            `<button class="v-btn-icon" title="Kích hoạt lại" onclick="toggleVoucherStatus('${v.code}', 'active')"><i class="fa-solid fa-play"></i></button>`
          }
          <button class="v-btn-icon delete" title="Xóa vĩnh viễn" onclick="deleteVoucher('${v.code}')"><i class="fa-solid fa-trash"></i></button>
        </div>
      </div>
    `;
  }).join('');
}

// Tab Switching
document.querySelectorAll('.tab-item').forEach(tab => {
  tab.addEventListener('click', () => {
    document.querySelectorAll('.tab-item').forEach(t => t.classList.remove('active'));
    tab.classList.add('active');
    voucherTab = tab.getAttribute('data-tab');
    fetchVouchers();
  });
});

const voucherModal = document.getElementById('voucher-modal');
const voucherForm = document.getElementById('voucher-form');

document.getElementById('open-add-voucher-modal')?.addEventListener('click', () => {
  voucherForm.reset();
  document.getElementById('v-form-code').disabled = false;
  document.getElementById('v-modal-title').textContent = 'Tạo Voucher mới';
  voucherModal.classList.add('active');
});

document.getElementById('close-voucher-modal')?.addEventListener('click', () => {
  voucherModal.classList.remove('active');
});

voucherForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  const data = {
    code: document.getElementById('v-form-code').value,
    title: document.getElementById('v-form-title').value,
    description: document.getElementById('v-form-desc').value,
    type: document.getElementById('v-form-type').value,
    value: parseInt(document.getElementById('v-form-value').value),
    min_spend: parseInt(document.getElementById('v-form-min').value),
    max_discount: parseInt(document.getElementById('v-form-max-discount').value) || null,
    total_limit: parseInt(document.getElementById('v-form-limit').value),
    expiry_date: document.getElementById('v-form-expiry').value || null
  };

  const res = await fetch('/api/v1/vouchers', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(data)
  });
  
  if (res.ok) {
    showToast('Đã lưu Voucher!');
    voucherModal.classList.remove('active');
    fetchVouchers();
  }
});

window.editVoucher = async (code) => {
  const res = await fetch('/api/v1/vouchers');
  const vouchers = await res.json();
  const v = vouchers.find(item => item.code === code);
  if (!v) return;

  document.getElementById('v-modal-title').textContent = 'Chỉnh sửa / Gia hạn Voucher';
  document.getElementById('v-form-code').value = v.code;
  document.getElementById('v-form-code').disabled = true;
  document.getElementById('v-form-title').value = v.title || '';
  document.getElementById('v-form-desc').value = v.description || '';
  document.getElementById('v-form-type').value = v.type;
  document.getElementById('v-form-value').value = v.value;
  document.getElementById('v-form-min').value = v.min_spend;
  document.getElementById('v-form-max-discount').value = v.max_discount || '';
  document.getElementById('v-form-limit').value = v.total_limit;
  if (v.expiry_date) document.getElementById('v-form-expiry').value = v.expiry_date.split('T')[0];
  
  voucherModal.classList.add('active');
};

window.toggleVoucherStatus = async (code, status) => {
  await fetch(`/api/v1/vouchers/${code}/status`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ status })
  });
  fetchVouchers();
  showToast(status === 'active' ? 'Đã kích hoạt mã' : 'Đã tạm dừng mã');
};

window.deleteVoucher = async (code) => {
  if (!await showConfirm(`Bạn có chắc chắn muốn xóa vĩnh viễn voucher ${code}? Hành động này không thể hoàn tác.`, 'Xóa Voucher')) return;
  
  const res = await fetch(`/api/v1/vouchers/${code}`, { method: 'DELETE' });
  if (res.ok) {
    showToast('Đã xóa Voucher!');
    fetchVouchers();
  } else {
    showToast('Không thể xóa Voucher này (có thể đã được sử dụng)', 'error');
  }
};

async function fetchSettings() {
  const res = await fetch('/api/v1/settings');
  systemSettings = await res.json();
  if (document.getElementById('set-tier-silver')) {
    document.getElementById('set-tier-silver').value = systemSettings.tier_silver;
    document.getElementById('set-tier-gold').value = systemSettings.tier_gold;
    document.getElementById('set-point-rate').value = systemSettings.point_rate;
  }
}

function setupAdminListeners() {
  document.getElementById('save-settings-btn')?.addEventListener('click', async () => {
    const data = {
      tier_silver: document.getElementById('set-tier-silver').value,
      tier_gold: document.getElementById('set-tier-gold').value,
      point_rate: document.getElementById('set-point-rate').value
    };
    await fetch('/api/v1/settings', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data) });
    showToast('Đã lưu cài đặt!');
  });


}

// --- SSE ---
function setupSSE() {
  const es = new EventSource('/api/v1/stream');
  es.onmessage = (e) => {
    const msg = JSON.parse(e.data);
    
    // Nếu đang mở Modal Thêm/Sửa sản phẩm, ưu tiên điền barcode vào form
    const productModal = document.getElementById('product-modal');
    if (productModal && productModal.classList.contains('active')) {
      const barcodeInput = document.getElementById('form-barcode');
      if (barcodeInput) {
        barcodeInput.value = msg.product ? msg.product.barcode : (msg.barcode || '');
        showToast('Đã nhận mã vạch vào form');
        return; // Dừng xử lý các logic bán hàng bên dưới
      }
    }

    if (msg.type === 'scan_product') {
      if (modeToggle.checked) showPriceCheck(msg.product);
      else addToCart(msg.product);
    } else if (msg.type === 'scan_customer') {
      currentCustomer = msg.customer; updateCustomerTag(); showToast(`Chào mừng ${currentCustomer.full_name}`);
    } else if (msg.type === 'scan_voucher') {
      currentVoucher = msg.voucher; updateTotal(); showToast(`Áp dụng Voucher: ${currentVoucher.code}`);
    } else if (msg.type === 'scan_new') {
      showToast('Mã lạ! Vui lòng kiểm tra.', 'warning');
    }
  };
}

// --- SHARED UI ---
function showToast(message, type = 'success') {
  const container = document.getElementById('toast-container');
  const toast = document.createElement('div');
  toast.className = `toast toast-${type}`;
  toast.innerHTML = `
    <i class="fa-solid ${type === 'success' ? 'fa-check-circle' : type === 'error' ? 'fa-exclamation-circle' : 'fa-info-circle'}"></i>
    <span>${message}</span>
  `;
  container.appendChild(toast);
  setTimeout(() => {
    toast.style.opacity = '0';
    toast.style.transform = 'translateY(-20px)';
    setTimeout(() => toast.remove(), 500);
  }, 3000);
}

function showConfirm(msg, title = 'Xác nhận') {
  return new Promise((resolve) => {
    const modal = document.getElementById('confirm-modal');
    if (!modal) return resolve(confirm(msg)); // Fallback if modal missing
    
    document.getElementById('confirm-title').textContent = title;
    document.getElementById('confirm-msg').textContent = msg;
    modal.classList.add('active');

    const handleYes = () => {
      modal.classList.remove('active');
      cleanup();
      resolve(true);
    };

    const handleNo = () => {
      modal.classList.remove('active');
      cleanup();
      resolve(false);
    };

    const cleanup = () => {
      document.getElementById('btn-confirm-yes').removeEventListener('click', handleYes);
      document.getElementById('btn-confirm-no').removeEventListener('click', handleNo);
    };

    document.getElementById('btn-confirm-yes').addEventListener('click', handleYes);
    document.getElementById('btn-confirm-no').addEventListener('click', handleNo);
  });
}

function showPrompt(msg, title = 'Tra cứu', placeholder = '...') {
  return new Promise((resolve) => {
    const modal = document.getElementById('prompt-modal');
    if (!modal) return resolve(prompt(msg));
    
    document.getElementById('prompt-title').textContent = title;
    document.getElementById('prompt-msg').textContent = msg;
    const input = document.getElementById('prompt-input');
    input.value = '';
    input.placeholder = placeholder;
    modal.classList.add('active');
    input.focus();

    const handleOk = () => {
      const val = input.value;
      modal.classList.remove('active');
      cleanup();
      resolve(val);
    };

    const handleCancel = () => {
      modal.classList.remove('active');
      cleanup();
      resolve(null);
    };

    const cleanup = () => {
      document.getElementById('btn-prompt-ok').removeEventListener('click', handleOk);
      document.getElementById('btn-prompt-cancel').removeEventListener('click', handleCancel);
      input.removeEventListener('keypress', handleEnter);
    };

    const handleEnter = (e) => { if (e.key === 'Enter') handleOk(); };

    document.getElementById('btn-prompt-ok').addEventListener('click', handleOk);
    document.getElementById('btn-prompt-cancel').addEventListener('click', handleCancel);
    input.addEventListener('keypress', handleEnter);
  });
}

function renderPagination(id, total, current, cb) {
  const container = document.getElementById(id);
  if (!container || total <= 1) { container.innerHTML = ''; return; }
  let html = '';
  for (let i = 1; i <= total; i++) html += `<button class="pg-btn ${i === current ? 'active' : ''}" onclick="${id}Click(${i})">${i}</button>`;
  container.innerHTML = html;
  window[`${id}Click`] = cb;
}

// --- RE-IMPLEMENTING REMAINING VIEWS ---
async function fetchTransactions() {
  const res = await fetch('/api/v1/transactions');
  transactions = await res.json();
  renderTransactions();
}

function renderTransactions() {
  const searchQ = document.getElementById('trans-search').value.toLowerCase();
  let filtered = transactions.filter(t => t.id.toString().includes(searchQ));
  const grid = document.getElementById('history-grid');
  const startIdx = (transPage - 1) * transLimit;
  const pageItems = filtered.slice(startIdx, startIdx + transLimit);
  grid.innerHTML = pageItems.map(t => `
    <div class="receipt-card">
      <div class="receipt-header"><div class="receipt-id-tag">#${t.id}</div><div class="receipt-date">${new Date(t.created_at).toLocaleDateString()}</div></div>
      <div class="receipt-body"><div class="receipt-total">${formatCurrency(t.total_amount)}</div></div>
      <button class="btn-view-detail" onclick="viewTransDetail(${t.id}, '${t.created_at}', ${t.total_amount})">CHI TIẾT</button>
    </div>
  `).join('');
  renderPagination('trans_pagination', Math.ceil(filtered.length / transLimit), transPage, p => { transPage = p; renderTransactions(); });
}

window.viewTransDetail = async (id, date, total) => {
  const res = await fetch(`/api/v1/transactions/${id}`);
  const items = await res.json();
  const modal = document.createElement('div');
  modal.className = 'modal active';
  modal.innerHTML = `
    <div class="modal-content">
      <h2>Hóa đơn #${id}</h2>
      <p>${new Date(date).toLocaleString('vi-VN')}</p>
      <div style="margin:1rem 0; max-height:300px; overflow-y:auto;">
        ${items.map(i => `
          <div style="display:flex; justify-content:space-between; padding:0.5rem 0; border-bottom:1px solid #eee;">
            <span>${i.name} x${i.quantity}</span>
            <span>${formatCurrency(i.price_at_time * i.quantity)}</span>
          </div>
        `).join('')}
      </div>
      <div style="text-align:right; font-weight:900; font-size:1.2rem;">Tổng: ${formatCurrency(total)}</div>
      <button class="btn-primary" onclick="this.closest('.modal').remove()">ĐÓNG</button>
    </div>
  `;
  document.body.appendChild(modal);
};

async function fetchStats() {
  const timeframe = document.getElementById('stats-filter').value;
  const res = await fetch('/api/v1/stats');
  const data = await res.json();
  document.getElementById('stat-revenue').textContent = formatCurrency(data.total_revenue);
  document.getElementById('stat-count').textContent = data.transaction_count;
  document.getElementById('stat-low-count').textContent = data.low_stock.length;
  updateChart(data.recent_transactions, timeframe);
}

function initCharts() {
  const ctx = document.getElementById('salesChart')?.getContext('2d');
  if (!ctx) return;
  salesChart = new Chart(ctx, {
    type: 'line',
    data: { labels: [], datasets: [{ label: 'Doanh thu', data: [], borderColor: '#4f46e5', backgroundColor: 'rgba(79, 70, 229, 0.05)', fill: true, tension: 0.4 }] },
    options: { responsive: true, maintainAspectRatio: false, scales: { y: { beginAtZero: true } } }
  });
}

function updateChart(transactions, timeframe) {
  if (!salesChart) return;
  let chartData = {};
  
  // Sắp xếp transactions từ cũ đến mới
  const sorted = [...transactions].sort((a, b) => new Date(a.created_at) - new Date(b.created_at));

  sorted.forEach(t => {
    const date = new Date(t.created_at);
    let key = date.toLocaleDateString('vi-VN', { day: '2-digit', month: '2-digit' });
    
    if (timeframe === 'year' || timeframe === 'quarter') {
      key = `T${date.getMonth() + 1}`;
    }
    
    chartData[key] = (chartData[key] || 0) + t.total_amount;
  });

  salesChart.data.labels = Object.keys(chartData);
  salesChart.data.datasets[0].data = Object.values(chartData);
  salesChart.update();
}

function setupFilters() {
  document.getElementById('inv-search')?.addEventListener('input', () => { invPage = 1; renderInventory(); });
  document.getElementById('inv-filter-category')?.addEventListener('change', () => { invPage = 1; renderInventory(); });
  document.getElementById('inv-filter-stock')?.addEventListener('change', () => { invPage = 1; renderInventory(); });
  document.getElementById('inv-filter-sort')?.addEventListener('change', () => { invPage = 1; renderInventory(); });
  document.getElementById('trans-search')?.addEventListener('input', () => { transPage = 1; renderTransactions(); });
  document.getElementById('stats-filter')?.addEventListener('change', fetchStats);
}

window.editProduct = (barcode) => {
  const p = products.find(prod => prod.barcode === barcode);
  if (!p) return;
  
  const modal = document.getElementById('product-modal');
  document.getElementById('modal-title').textContent = 'Sửa thông tin sản phẩm';
  document.getElementById('form-barcode').value = p.barcode;
  document.getElementById('form-barcode').disabled = true;
  document.getElementById('form-name').value = p.name;
  document.getElementById('form-price').value = p.price;
  document.getElementById('form-stock').value = p.stock;
  document.getElementById('form-unit').value = p.unit || '';
  document.getElementById('form-min-stock').value = p.min_stock || 5;
  document.getElementById('form-image').value = p.image_url || '';
  document.getElementById('form-category').value = p.category || 'Khác';
  
  isProductModalOpen = true;
  modal.classList.add('active');
};
window.deleteProduct = async (barcode) => { 
  if (await showConfirm('Bạn có chắc chắn muốn xóa sản phẩm này?', 'Xác nhận xóa')) { 
    try {
      const res = await fetch(`/api/v1/products/${barcode}`, { method: 'DELETE' }); 
      if (res.ok) {
        fetchInventory(); 
        showToast('Đã xóa sản phẩm');
      } else {
        showToast('Lỗi khi xóa sản phẩm', 'error');
      }
    } catch (err) {
      showToast('Lỗi kết nối', 'error');
    }
  } 
};
// --- CUSTOMER MODAL LOGIC ---
const customerModal = document.getElementById('customer-modal');
window.openAddCustomer = (phone) => {
  document.getElementById('c-form-phone').value = phone || '';
  document.getElementById('c-form-name').value = '';
  customerModal.classList.add('active');
  searchResults.classList.remove('active');
};
document.getElementById('close-customer-modal').onclick = () => customerModal.classList.remove('active');

document.getElementById('customer-form').onsubmit = async (e) => {
  e.preventDefault();
  const data = {
    phone: document.getElementById('c-form-phone').value,
    full_name: document.getElementById('c-form-name').value
  };
  const res = await fetch('/api/v1/customers', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(data)
  });
  if (res.ok) {
    currentCustomer = await res.json();
    updateCustomerTag();
    customerModal.classList.remove('active');
    showToast('Đã đăng ký khách hàng thành công!');
  } else {
    const err = await res.json();
    showToast(err.error, 'error');
  }
};
