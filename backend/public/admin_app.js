async function loadStats() {
    try {
        const response = await fetch('/api/v1/stats');
        const stats = await response.json();
        
        document.getElementById('total-revenue').innerText = new Intl.NumberFormat('vi-VN', { style: 'currency', currency: 'VND' }).format(stats.total_revenue);
        document.getElementById('total-orders').innerText = stats.transaction_count;
        document.getElementById('low-stock-count').innerText = stats.low_stock.length;
    } catch (err) {
        console.error('Lỗi tải thống kê:', err);
    }
}

async function loadInventory() {
    try {
        const response = await fetch('/api/v1/products');
        const products = await response.json();
        
        const tbody = document.getElementById('inventory-table-body');
        tbody.innerHTML = '';
        
        products.forEach(p => {
            const row = document.createElement('tr');
            const stockClass = p.stock < p.min_stock ? 'low' : 'ok';
            
            row.innerHTML = `
                <td><img src="${p.image_url || 'https://via.placeholder.com/50'}" class="product-img"></td>
                <td><code>${p.barcode}</code></td>
                <td><strong>${p.name}</strong><br><small>${p.unit || 'Cái'}</small></td>
                <td>${new Intl.NumberFormat('vi-VN').format(p.price)} đ</td>
                <td><span class="stock-badge ${stockClass}">${p.stock}</span></td>
                <td>
                    <button class="btn-action" onclick="editProduct('${p.barcode}')" title="Sửa"><i class="fa-solid fa-pen-to-square"></i></button>
                    <button class="btn-action" onclick="deleteProduct('${p.barcode}')" title="Xóa"><i class="fa-solid fa-trash"></i></button>
                </td>
            `;
            tbody.appendChild(row);
        });
    } catch (err) {
        console.error('Lỗi tải danh sách kho:', err);
    }
}

function showAddProductModal() {
    document.getElementById('modal-title').innerText = 'Thêm sản phẩm mới';
    document.getElementById('product-form').reset();
    document.getElementById('product-modal').style.display = 'flex';
}

function closeModal() {
    document.getElementById('product-modal').style.display = 'none';
}

async function editProduct(barcode) {
    try {
        const response = await fetch(`/api/v1/products/search?q=${barcode}`);
        const results = await response.json();
        if (results.length > 0) {
            const p = results[0];
            document.getElementById('modal-title').innerText = 'Chỉnh sửa sản phẩm';
            document.getElementById('p-barcode').value = p.barcode;
            document.getElementById('p-name').value = p.name;
            document.getElementById('p-price').value = p.price;
            document.getElementById('p-stock').value = p.stock;
            document.getElementById('p-unit').value = p.unit || 'Cái';
            document.getElementById('p-image').value = p.image_url || '';
            document.getElementById('product-modal').style.display = 'flex';
        }
    } catch (err) {
        showToast('Không tìm thấy sản phẩm!', 'error');
    }
}

async function deleteProduct(barcode) {
    if (await showConfirm(`Bạn có chắc chắn muốn xóa sản phẩm ${barcode}?`, 'Xác nhận xóa')) {
        try {
            await fetch(`/api/v1/products/${barcode}`, { method: 'DELETE' });
            loadInventory();
            showToast('Đã xóa sản phẩm thành công');
        } catch (err) {
            showToast('Lỗi khi xóa!', 'error');
        }
    }
}

document.getElementById('product-form').onsubmit = async (e) => {
    e.preventDefault();
    const product = {
        barcode: document.getElementById('p-barcode').value,
        name: document.getElementById('p-name').value,
        price: parseInt(document.getElementById('p-price').value),
        stock: parseInt(document.getElementById('p-stock').value),
        unit: document.getElementById('p-unit').value,
        image_url: document.getElementById('p-image').value
    };

    try {
        const res = await fetch('/api/v1/products', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(product)
        });
        if (res.ok) {
            closeModal();
            loadInventory();
            loadStats();
            showToast('Đã lưu sản phẩm thành công!');
        } else {
            const errData = await res.json();
            showToast(errData.error || 'Lỗi khi lưu sản phẩm!', 'error');
        }
    } catch (err) {
        showToast('Lỗi kết nối server!', 'error');
    }
};

window.onclick = function(event) {
    const modal = document.getElementById('product-modal');
    if (event.target == modal) closeModal();
};

document.addEventListener('DOMContentLoaded', () => {
    loadStats();
    loadInventory();
});

function showToast(message, type = 'success') {
    const container = document.getElementById('toast-container');
    if (!container) return;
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
        if (!modal) return resolve(confirm(msg));
        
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
