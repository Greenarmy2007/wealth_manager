// Config
const API_BASE = '/api';

// Currency State
let currentCurrency = 'INR'; // Default to Rupees as requested
let exchangeRates = { USD: 1, INR: 87.0 }; // Fallback rates
const currencyLocales = {
    'USD': 'en-US',
    'EUR': 'de-DE',
    'GBP': 'en-GB',
    'INR': 'en-IN',
    'JPY': 'ja-JP',
    'CAD': 'en-CA',
    'AUD': 'en-AU'
};

async function initCurrency() {
    try {
        const res = await fetch('https://api.exchangerate-api.com/v4/latest/USD');
        if (res.ok) {
            const data = await res.json();
            exchangeRates = data.rates;
        }
    } catch (e) {
        console.warn("Using offline currency rates (INR: 87)");
    }
}

async function updateCurrency() {
    currentCurrency = document.getElementById('currencySelector').value;
    // Reload all data views
    await loadSummary();
    await loadTransactions();
    await initChart();
}

function getRate() {
    // If INR and we have a rate, use it. If not found, fallback to 87.
    if (currentCurrency === 'INR') return exchangeRates['INR'] || 87.0;
    return exchangeRates[currentCurrency] || 1;
}

// Stats
async function loadSummary() {
    const res = await fetch(`${API_BASE}/summary`);
    const data = await res.json();

    const assetsRes = await fetch(`${API_BASE}/assets`);
    const assets = await assetsRes.json();

    // Data from backend is in USD (Base)
    const rate = getRate();

    document.getElementById('net-worth').innerText = formatCurrency(data.net_worth * rate);
    document.getElementById('cash-available').innerText = formatCurrency(data.cash_available * rate);
    // Daily Expenses & Budget
    const dailyExpense = data.daily_expense * rate;
    const dailyExcluded = (data.daily_excluded || 0) * rate; // New field
    const dailyBudget = data.daily_budget * rate;

    document.getElementById('daily-expense').innerHTML = `${formatCurrency(dailyExpense)} 
        ${dailyExcluded > 0 ? `<div style='font-size: 0.7rem; color: #ffa600; margin-top: 5px;'>+ ${formatCurrency(dailyExcluded)} (Non-Budget)</div>` : ''}`;

    // Budget Status
    const budgetStatus = document.getElementById('budget-status');
    const budgetProgress = document.getElementById('budget-progress');

    if (dailyBudget > 0) {
        // We use backend provided remaining budget which accounts for Savings/SIPs
        const remaining = data.remaining_budget * rate;
        // Calculation of "consumed" for progress bar
        const consumed = dailyBudget - remaining;
        const percent = Math.min((consumed / dailyBudget) * 100, 100);

        budgetProgress.style.width = `${percent}%`;

        if (remaining > 0.01) { // Positive remaining
            budgetStatus.innerHTML = `Remaining: <b>${formatCurrency(remaining)}</b> / ${formatCurrency(dailyBudget)}`;
            budgetProgress.style.background = 'var(--success)';
            budgetProgress.style.boxShadow = '0 0 10px var(--success)';
        } else {
            // Over Budget or Zero
            const overAmt = Math.abs(remaining);
            budgetStatus.innerHTML = `Over Budget: <b style="color: var(--danger)">${formatCurrency(overAmt)}</b>`;
            budgetProgress.style.background = 'var(--danger)';
            budgetProgress.style.boxShadow = '0 0 10px var(--danger)';
            // Fill bar completely when over budget
            budgetProgress.style.width = '100%';
        }
    } else {
        budgetStatus.innerText = "No Budget Set";
        budgetProgress.style.width = '0%';
    }

    document.getElementById('daily-saving').innerText = formatCurrency(data.daily_saving * rate);

    // Add Total Savings display if element exists, or just append to daily saving
    const totalSavings = data.total_savings * rate;
    const dailySavingEl = document.getElementById('daily-saving').parentElement;

    // Check if we already added the total savings element
    let totalEl = document.getElementById('total-saving-display');
    if (!totalEl) {
        totalEl = document.createElement('div');
        totalEl.id = 'total-saving-display';
        totalEl.style.fontSize = '0.8rem';
        totalEl.style.color = 'var(--text-muted)';
        totalEl.style.marginTop = '0.5rem';
        dailySavingEl.appendChild(totalEl);
    }
    totalEl.innerHTML = `Total Lifetime: <b>${formatCurrency(totalSavings)}</b>`;

    // Calculate Investment Portfolio Totals
    const portfolios = {
        'stock': { current: 0, cost: 0, ids: { value: 'stocks-total-value', gain: 'stocks-gain-loss' } },
        'mutual_fund': { current: 0, cost: 0, ids: { value: 'mf-total-value', gain: 'mf-gain-loss' } },
        'crypto': { current: 0, cost: 0, ids: { value: 'crypto-total-value', gain: 'crypto-gain-loss' } }
    };

    assets.forEach(a => {
        let type = a.type;
        if (type === 'sip') type = 'mutual_fund'; // Aggregate SIPs into MF portfolio

        if (portfolios[type]) {
            portfolios[type].current += (a.current_value * (a.quantity || 1)) * rate;
            portfolios[type].cost += (a.purchase_price || 0) * rate;
        }
    });

    Object.keys(portfolios).forEach(key => {
        const p = portfolios[key];
        const valEl = document.getElementById(p.ids.value);
        const gainEl = document.getElementById(p.ids.gain);

        if (valEl) valEl.innerText = formatCurrency(p.current);
        if (gainEl) {
            const gain = p.current - p.cost;
            const gainPct = p.cost > 0 ? (gain / p.cost * 100).toFixed(2) : 0;
            const color = gain >= 0 ? 'var(--success)' : 'var(--danger)';
            gainEl.innerHTML = `<span style="color: ${color}">${gain >= 0 ? '+' : ''}${formatCurrency(gain)} (${gainPct}%)</span>`;
        }
    });
}

// Budget Logic
async function submitBudget(e) {
    e.preventDefault();
    const rate = getRate();
    const amountVal = parseFloat(document.getElementById('budgetAmount').value);

    // Convert to USD to store
    const amountUSD = amountVal / rate;

    await fetch(`${API_BASE}/set_budget`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ amount: amountUSD })
    });

    closeModal('budgetModal');
    loadSummary();
    e.target.reset(); // Corrected form reset
}

async function transferToSavings() {
    if (!confirm("Are you sure you want to transfer the remaining daily budget to savings?")) return;

    const res = await fetch(`${API_BASE}/transfer_remaining_to_savings`, {
        method: 'POST'
    });
    const result = await res.json();

    if (result.status === 'success') {
        alert(result.message);
        loadSummary();
        loadTransactions();
    } else {
        alert("Error: " + result.message);
    }
}

// Transactions
async function loadTransactions() {
    const res = await fetch(`${API_BASE}/transactions`);
    const transactions = await res.json();

    const tbody = document.getElementById('tx-table-body');
    tbody.innerHTML = '';

    const rate = getRate();

    transactions.forEach(tx => {
        const tr = document.createElement('tr');
        tr.innerHTML = `
            <td data-label="Type">${tx.type.toUpperCase()}</td>
            <td data-label="Category">${tx.category}</td>
            <td data-label="Amount" class="amount ${tx.type}">${formatCurrency(tx.amount * rate)}</td>
        `;
        tbody.appendChild(tr);
    });
}

// Crypto
async function loadCrypto() {
    const ticker = document.getElementById('crypto-ticker');
    // We don't fetch new prices, we just convert the USD ones we get or fetch again if cache needed.
    // Ideally we fetch again to get fresh data, but we can also just rely on the USD base.
    try {
        const res = await fetch(`${API_BASE}/crypto_prices`);
        const data = await res.json();

        if (data.error) {
            ticker.innerHTML = '<div class="crypto-item">Api Error</div>';
            return;
        }

        ticker.innerHTML = '';
        const rate = getRate();

        Object.keys(data).forEach(coin => {
            const info = data[coin];
            // info.usd is the price in USD
            const price = info.usd * rate;

            const div = document.createElement('div');
            div.className = 'crypto-item';
            div.innerHTML = `
                <div class="crypto-id">${coin}</div>
                <div class="crypto-price">${formatCurrency(price)}</div>
                <div class="crypto-change" style="color: ${info.usd_24h_change > 0 ? '#00ff9d' : '#ff4d4d'}">
                    ${info.usd_24h_change.toFixed(2)}%
                </div>
            `;
            ticker.appendChild(div);
        });
    } catch (e) {
        ticker.innerHTML = '<div class="crypto-item">Offline</div>';
    }
}

// Forms
async function submitTransaction(e) {
    e.preventDefault();
    const rate = getRate();
    // Convert Input (Displayed Currency) -> Base (USD)
    const amountInSelected = parseFloat(document.getElementById('txAmount').value);
    const amountInUSD = amountInSelected / rate;

    const data = {
        type: document.getElementById('txType').value,
        category: document.getElementById('txCategory').value,
        amount: amountInUSD, // Send USD to backend
        account_id: document.getElementById('txAccount').value
    };

    await fetch(`${API_BASE}/add_transaction`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(data)
    });

    closeModal('transactionModal');
    loadSummary();
    loadTransactions();
    e.target.reset();
}

async function submitAsset(e) {
    e.preventDefault();
    const rate = getRate();
    // Convert Input -> Base
    const valueInSelected = parseFloat(document.getElementById('assetValue').value);
    const valueInUSD = valueInSelected / rate;

    const data = {
        name: document.getElementById('assetName').value,
        type: document.getElementById('assetType').value,
        quantity: document.getElementById('assetQty').value,
        value: valueInUSD,
        ticker: document.getElementById('assetTicker').value,
        account_id: document.getElementById('assetAccount').value
    };

    await fetch(`${API_BASE}/add_asset`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(data)
    });

    closeModal('assetModal');
    loadSummary();
    initChart(); // Refresh chart
    if (document.getElementById('investments-page').style.display === 'block') loadInvestmentsPage();
    e.target.reset();
}

// Smart calculation for asset fields (Price × Quantity = Value)
function calculateAssetFields(changedField) {
    const priceInput = document.getElementById('assetPricePerUnit');
    const qtyInput = document.getElementById('assetQty');
    const valueInput = document.getElementById('assetValue');

    const price = parseFloat(priceInput.value) || 0;
    const qty = parseFloat(qtyInput.value) || 0;
    const value = parseFloat(valueInput.value) || 0;

    // Calculate based on which field was changed
    if (changedField === 'price') {
        if (price > 0 && qty > 0) {
            valueInput.value = (price * qty).toFixed(2);
        } else if (price > 0 && value > 0) {
            qtyInput.value = (value / price).toFixed(4);
        }
    } else if (changedField === 'quantity') {
        if (qty > 0 && price > 0) {
            valueInput.value = (price * qty).toFixed(2);
        } else if (qty > 0 && value > 0) {
            priceInput.value = (value / qty).toFixed(2);
        }
    } else if (changedField === 'value') {
        if (value > 0 && qty > 0) {
            priceInput.value = (value / qty).toFixed(2);
        } else if (value > 0 && price > 0) {
            qtyInput.value = (value / price).toFixed(4);
        }
    }
}


// Charts
let wealthChart = null;
let assetGrowthChartInstance = null;
async function initChart() {
    const res = await fetch(`${API_BASE}/assets`);
    const assets = await res.json();
    const rate = getRate();

    // Group by type
    const distribution = {};
    assets.forEach(a => {
        // Value in DB is USD, convert to View for consistency, though % is same.
        // But the tooltip might show values, so let's convert.
        const val = (a.current_value * (a.quantity || 1)) * rate;
        distribution[a.type] = (distribution[a.type] || 0) + val;
    });

    const ctx = document.getElementById('wealthChart').getContext('2d');

    if (wealthChart) wealthChart.destroy();

    wealthChart = new Chart(ctx, {
        type: 'doughnut',
        data: {
            labels: Object.keys(distribution).map(k => k.replace('_', ' ').toUpperCase()),
            datasets: [{
                data: Object.values(distribution),
                backgroundColor: ['#00e5ff', '#7c4dff', '#00ff9d', '#ff4d4d', '#ffa600'],
                borderWidth: 0
            }]
        },
        options: {
            responsive: true,
            plugins: {
                legend: { position: 'right', labels: { color: 'white' } },
                tooltip: {
                    callbacks: {
                        label: function (context) {
                            let label = context.label || '';
                            if (label) {
                                label += ': ';
                            }
                            if (context.parsed !== null) {
                                label += formatCurrency(context.parsed);
                            }
                            return label;
                        }
                    }
                }
            }
        }
    });
}

// Utils
function formatCurrency(num) {
    // Handle small crypto numbers?
    return new Intl.NumberFormat(currencyLocales[currentCurrency] || 'en-US', {
        style: 'currency',
        currency: currentCurrency
    }).format(num);
}

function calculateProjectedGoal() {
    const initial = parseFloat(document.getElementById('clInitialInvestment').value) || 0;
    const months = parseInt(document.getElementById('clDurationMonths').value) || 0;
    const minPct = parseFloat(document.getElementById('clTargetMin').value) || 0;
    const maxPct = parseFloat(document.getElementById('clTargetMax').value) || 0;

    if (initial > 0 && months > 0) {
        // Compound Monthly Interest Formula: A = P(1 + r)^n
        const minTarget = initial * Math.pow(1 + (minPct / 100), months);
        const maxTarget = initial * Math.pow(1 + (maxPct / 100), months);

        // We set the main goal to the Max/Optimistic target
        document.getElementById('clTargetAmount').value = maxTarget.toFixed(2);

        // Show range in info
        document.getElementById('projection-info').innerHTML =
            `Range: <b>${formatCurrency(minTarget)}</b> (Min) to <b>${formatCurrency(maxTarget)}</b> (Max)`;
    } else {
        document.getElementById('clTargetAmount').value = 0;
        document.getElementById('projection-info').innerText = "Projected based on Max Monthly Return";
    }
}

function openModal(id) {
    document.getElementById(id).style.display = 'flex';
    if (id === 'addClientModal') calculateProjectedGoal(); // Init stats
}

function closeModal(id) {
    document.getElementById(id).style.display = 'none';
}

// Calendar State
let currentCalendarDate = new Date();

// Navigation
function showSection(id) {
    // Hide all sections
    document.querySelectorAll('.page-section').forEach(el => el.style.display = 'none');
    // Show selected
    const pageId = id.endsWith('-page') ? id : id + '-page';
    const finalId = document.getElementById(pageId) ? pageId : 'dashboard-page';

    document.getElementById(finalId).style.display = 'block';

    // Toggle Header Actions (Transactions, Assets, Debt buttons)
    const headerActions = document.getElementById('header-actions');
    if (headerActions) {
        // Only show on dashboard
        if (id === 'dashboard' || id === '') {
            headerActions.style.display = 'flex';
        } else {
            headerActions.style.display = 'none';
        }
    }

    // Update Nav
    document.querySelectorAll('.nav-link').forEach(el => el.classList.remove('active'));

    const links = document.querySelectorAll('.nav-link');
    links.forEach(link => {
        if (link.onclick.toString().includes(`'${id}'`)) {
            link.classList.add('active');
        }
    });

    // Refresh data for the specific page
    if (id === 'dashboard') {
        loadSummary();
        loadTransactions();
        loadAccountDropdowns();
    }
    if (id === 'transactions') loadFullTransactions();
    if (id === 'accounts') loadAccountsPage();
    if (id === 'assets') {
        loadAssetsPage();
        loadAccountDropdowns();
    }
    if (id === 'debts') loadDebtsPage();
    if (id === 'calendar') renderCalendar();
    if (id === 'investments') {
        loadInvestmentsPage();
        loadAccountDropdowns();
    }
    if (id === 'crypto') loadCryptoPage();
    if (id === 'daily-expenses') {
        loadDailyExpensesPage();
        loadAccountDropdowns();
    }
    if (id === 'clients') loadClients();
    if (id === 'discipline') loadDisciplineReport();
}

// ============= DAILY EXPENSES PAGE FUNCTIONS =============

async function loadDailyExpensesPage() {
    // Set today's date display
    const today = new Date();
    const options = { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' };
    document.getElementById('today-date-display').innerText = today.toLocaleDateString('en-US', options);

    await loadTodayExpenses();
    await loadDailyStats();
}

async function addQuickExpense(e) {
    e.preventDefault();

    const rate = getRate();
    const name = document.getElementById('quickExpenseName').value;
    const amountDisplay = parseFloat(document.getElementById('quickExpenseAmount').value);
    const category = document.getElementById('quickExpenseCategory').value;
    const account_id = document.getElementById('quickExpenseAccount').value;

    // Convert to USD
    const amountUSD = amountDisplay / rate;

    const data = {
        type: 'expense',
        category: category,
        amount: amountUSD,
        description: name,
        account_id: account_id
    };

    await fetch(`${API_BASE}/add_transaction`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(data)
    });

    // Reset form
    e.target.reset();

    // Reload page data
    await loadDailyExpensesPage();
    await loadSummary(); // Update dashboard
    await loadTransactions(); // Update dashboard widget
}

async function loadTodayExpenses() {
    try {
        const res = await fetch(`${API_BASE}/transactions?limit=all`);
        const allTransactions = await res.json();
        const rate = getRate();

        // Filter for today's expenses only
        const today = new Date().toISOString().split('T')[0];
        const todayExpenses = allTransactions.filter(tx =>
            tx.date === today && (tx.type === 'expense' || tx.type === 'critical_expense')
        );

        const container = document.getElementById('today-expenses-list');

        if (todayExpenses.length === 0) {
            container.innerHTML = '<p style="color: var(--text-muted); text-align: center; padding: 2rem;">No expenses recorded today. Add your first expense above!</p>';
            return;
        }

        // Sort by ID descending (newest first)
        todayExpenses.sort((a, b) => b.id - a.id);

        let html = '<div style="display: flex; flex-direction: column; gap: 0.75rem;">';

        todayExpenses.forEach(expense => {
            const amount = expense.amount * rate;
            const isCritical = expense.type === 'critical_expense';
            const badgeColor = isCritical ? '#ffa600' : 'var(--danger)';
            const badge = isCritical ? 'Non-Budget' : 'Budget';

            html += `
                <div style="background: rgba(255,255,255,0.03); padding: 1rem; border-radius: 8px; border-left: 3px solid ${badgeColor}; display: flex; justify-content: space-between; align-items: center;">
                    <div style="flex: 1;">
                        <div style="font-weight: bold; font-size: 1.1rem; margin-bottom: 0.25rem;">
                            ${expense.description || 'Unnamed Expense'}
                        </div>
                        <div style="color: var(--text-muted); font-size: 0.85rem;">
                            ${expense.category} • <span style="color: ${badgeColor};">${badge}</span>
                        </div>
                    </div>
                    <div style="display: flex; align-items: center; gap: 1rem;">
                        <div style="font-size: 1.3rem; font-weight: bold; color: ${badgeColor};">
                            ${formatCurrency(amount)}
                        </div>
                        <div style="display: flex; gap: 0.5rem;">
                            <button class="btn" style="padding: 0.3rem 0.6rem; font-size: 0.8rem; background: var(--accent);" onclick="editDailyExpense(${expense.id}, '${expense.description}', ${expense.amount}, '${expense.category}')">Edit</button>
                            <button class="btn" style="padding: 0.3rem 0.6rem; font-size: 0.8rem; background: var(--danger); color: white;" onclick="deleteDailyExpense(${expense.id})">Del</button>
                        </div>
                    </div>
                </div>
            `;
        });

        html += '</div>';
        container.innerHTML = html;

    } catch (e) {
        console.error("Error loading today's expenses:", e);
        document.getElementById('today-expenses-list').innerHTML = '<div style="color: var(--danger); padding: 2rem; text-align: center;">Failed to load expenses.</div>';
    }
}

async function loadDailyStats() {
    try {
        const res = await fetch(`${API_BASE}/summary`);
        const data = await res.json();
        const rate = getRate();

        // Today's total expenses
        const todayTotal = data.daily_expense * rate;
        const todayExcluded = (data.daily_excluded || 0) * rate;
        const combinedTotal = todayTotal + todayExcluded;

        // Get expense count
        const txRes = await fetch(`${API_BASE}/transactions?limit=all`);
        const allTx = await txRes.json();
        const today = new Date().toISOString().split('T')[0];
        const todayExpenses = allTx.filter(tx =>
            tx.date === today && (tx.type === 'expense' || tx.type === 'critical_expense')
        );
        const expenseCount = todayExpenses.length;

        document.getElementById('today-total-expense').innerText = formatCurrency(combinedTotal);
        document.getElementById('today-expense-count').innerText = `${expenseCount} expense${expenseCount !== 1 ? 's' : ''}`;

        // Budget remaining
        const dailyBudget = data.daily_budget * rate;
        const remaining = data.remaining_budget * rate;

        document.getElementById('today-budget-remaining').innerText = formatCurrency(remaining);

        if (dailyBudget > 0) {
            const percentUsed = ((dailyBudget - remaining) / dailyBudget * 100).toFixed(0);
            if (remaining > 0) {
                document.getElementById('today-budget-status').innerHTML = `${percentUsed}% used`;
                document.getElementById('today-budget-status').style.color = remaining < dailyBudget * 0.2 ? 'var(--danger)' : 'var(--success)';
            } else {
                document.getElementById('today-budget-status').innerHTML = 'Over budget!';
                document.getElementById('today-budget-status').style.color = 'var(--danger)';
            }
        } else {
            document.getElementById('today-budget-status').innerText = 'No budget set';
        }

        // Average per expense
        const avgExpense = expenseCount > 0 ? combinedTotal / expenseCount : 0;
        document.getElementById('today-avg-expense').innerText = formatCurrency(avgExpense);

    } catch (e) {
        console.error("Error loading daily stats:", e);
    }
}

async function editDailyExpense(id, currentName, currentAmount, currentCategory) {
    const rate = getRate();
    const amountDisplay = currentAmount * rate;

    const newName = prompt("Edit expense name:", currentName);
    if (newName === null) return; // Cancelled

    const newAmountStr = prompt("Edit amount:", amountDisplay.toFixed(2));
    if (newAmountStr === null) return; // Cancelled

    const newAmount = parseFloat(newAmountStr);
    if (isNaN(newAmount) || newAmount <= 0) {
        alert("Invalid amount");
        return;
    }

    const newCategory = prompt("Edit category:", currentCategory) || currentCategory;

    // Delete old transaction and add new one (simpler than update endpoint)
    try {
        await fetch(`${API_BASE}/delete_transaction/${id}`, { method: 'DELETE' });

        const amountUSD = newAmount / rate;
        const data = {
            type: 'expense',
            category: newCategory,
            amount: amountUSD,
            description: newName
        };

        await fetch(`${API_BASE}/add_transaction`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(data)
        });

        await loadDailyExpensesPage();
        await loadSummary();
        await loadTransactions();
    } catch (e) {
        alert("Failed to edit expense: " + e.message);
    }
}

async function deleteDailyExpense(id) {
    if (!confirm("Delete this expense?")) return;

    try {
        await fetch(`${API_BASE}/delete_transaction/${id}`, { method: 'DELETE' });
        await loadDailyExpensesPage();
        await loadSummary();
        await loadTransactions();
    } catch (e) {
        alert("Delete failed: " + e.message);
    }
}


// ============= CRYPTO PAGE FUNCTIONS =============

// Define popular coins and stablecoins
const POPULAR_COINS = ['bitcoin', 'ethereum', 'binancecoin', 'solana', 'ripple', 'cardano', 'dogecoin', 'polkadot', 'avalanche-2'];
const STABLECOINS = ['tether', 'usd-coin', 'binance-usd', 'dai'];

async function loadCryptoPage() {
    await loadCryptoPortfolio();
    await loadPopularCoins();
    await loadStablecoins();
}

async function loadCryptoPortfolio() {
    try {
        const res = await fetch(`${API_BASE}/assets`);
        const all_assets = await res.json();
        const rate = getRate();

        // Filter for crypto assets
        const cryptoAssets = all_assets.filter(a => a.type === 'crypto');

        const container = document.getElementById('crypto-portfolio');

        if (cryptoAssets.length === 0) {
            container.innerHTML = '<p style="color: var(--text-muted); padding: 2rem; text-align: center;">No crypto holdings yet. Click "Buy Crypto" to start!</p>';
            return;
        }

        let html = '<table class="table"><thead><tr><th>Coin</th><th>Symbol</th><th>Quantity</th><th>Avg Buy Price</th><th>Current Value</th><th>Gain/Loss</th><th>Actions</th></tr></thead><tbody>';

        cryptoAssets.forEach(crypto => {
            const currentVal = crypto.current_value * rate;
            const costBasis = (crypto.purchase_price || 0) * rate;
            const gainLoss = currentVal - costBasis;
            const gainLossPct = costBasis > 0 ? ((gainLoss / costBasis) * 100).toFixed(2) : 0;
            const gainLossColor = gainLoss >= 0 ? 'var(--success)' : 'var(--danger)';
            const avgBuyPrice = costBasis / (crypto.quantity || 1);

            html += `<tr>
                <td data-label="Coin">${crypto.name}</td>
                <td data-label="Symbol" style="color: var(--text-muted);">${crypto.ticker || 'N/A'}</td>
                <td data-label="Quantity">${crypto.quantity}</td>
                <td data-label="Avg Buy Price">${formatCurrency(avgBuyPrice)}</td>
                <td data-label="Current Value">${formatCurrency(currentVal)}</td>
                <td data-label="Gain/Loss" style="color: ${gainLossColor}; font-weight: bold;">${formatCurrency(gainLoss)} (${gainLossPct}%)</td>
                <td data-label="Actions">
                    <button class="btn" style="padding: 0.2rem 0.5rem; font-size: 0.8rem; background: var(--success); color: #000; margin-right: 5px;" onclick="window.sellAsset(${crypto.id})">Sell</button>
                    <button class="btn" style="padding: 0.2rem 0.5rem; font-size: 0.8rem; background: var(--danger); color: white;" onclick="window.deleteAsset(${crypto.id})">Del</button>
                </td>
            </tr>`;
        });

        html += '</tbody></table>';
        container.innerHTML = html;

    } catch (e) {
        console.error("Error loading crypto portfolio:", e);
        document.getElementById('crypto-portfolio').innerHTML = '<div>Error loading portfolio.</div>';
    }
}

async function loadPopularCoins() {
    try {
        const res = await fetch(`${API_BASE}/crypto_prices_extended?coins=${POPULAR_COINS.join(',')}`);
        const data = await res.json();
        const rate = getRate();
        const container = document.getElementById('popular-coins-grid');

        container.innerHTML = '';

        POPULAR_COINS.forEach(coinId => {
            if (data[coinId]) {
                const coin = data[coinId];
                const price = coin.usd * rate;
                const change = coin.usd_24h_change || 0;
                const changeColor = change >= 0 ? 'var(--success)' : 'var(--danger)';

                const card = document.createElement('div');
                card.style.cssText = 'background: rgba(255,255,255,0.03); padding: 1.5rem; border-radius: 12px; border: 1px solid rgba(255,255,255,0.05);';
                card.innerHTML = `
                    <div style="font-weight: bold; text-transform: capitalize; margin-bottom: 0.5rem;">${coinId.replace(/-/g, ' ')}</div>
                    <div style="font-size: 1.5rem; font-weight: bold; margin: 0.5rem 0;">${formatCurrency(price)}</div>
                    <div style="color: ${changeColor}; font-size: 0.9rem; margin-bottom: 1rem;">
                        ${change >= 0 ? '▲' : '▼'} ${Math.abs(change).toFixed(2)}% (24h)
                    </div>
                    <button class="btn" style="width: 100%; font-size: 0.8rem; padding: 0.5rem;" onclick="quickBuyCrypto('${coinId}', '${coinId.replace(/-/g, ' ')}')">Buy</button>
                `;
                container.appendChild(card);
            }
        });
    } catch (e) {
        console.error("Error loading popular coins:", e);
        document.getElementById('popular-coins-grid').innerHTML = '<div style="color: var(--danger); padding: 2rem; text-align: center;">Failed to load coin prices. Please try again.</div>';
    }
}

async function loadStablecoins() {
    try {
        const res = await fetch(`${API_BASE}/crypto_prices_extended?coins=${STABLECOINS.join(',')}`);
        const data = await res.json();
        const rate = getRate();
        const container = document.getElementById('stablecoins-grid');

        container.innerHTML = '';

        STABLECOINS.forEach(coinId => {
            if (data[coinId]) {
                const coin = data[coinId];
                const price = coin.usd * rate;

                const card = document.createElement('div');
                card.style.cssText = 'background: rgba(255,255,255,0.03); padding: 1.5rem; border-radius: 12px; border: 1px solid rgba(255,255,255,0.05);';
                card.innerHTML = `
                    <div style="font-weight: bold; text-transform: capitalize; margin-bottom: 0.5rem;">${coinId.replace(/-/g, ' ')}</div>
                    <div style="font-size: 1.5rem; font-weight: bold; margin: 0.5rem 0;">${formatCurrency(price)}</div>
                    <div style="color: var(--text-muted); font-size: 0.9rem; margin-bottom: 1rem;">Stable at ≈ $1.00</div>
                    <button class="btn" style="width: 100%; font-size: 0.8rem; padding: 0.5rem;" onclick="quickBuyCrypto('${coinId}', '${coinId.replace(/-/g, ' ')}')">Buy</button>
                `;
                container.appendChild(card);
            }
        });
    } catch (e) {
        console.error("Error loading stablecoins:", e);
        document.getElementById('stablecoins-grid').innerHTML = '<div style="color: var(--danger); padding: 2rem; text-align: center;">Failed to load stablecoin prices.</div>';
    }
}

function openBuyCrypto() {
    openModal('buyCryptoModal');
}

async function quickBuyCrypto(coinId, coinName) {
    // Pre-fill the modal with selected coin
    const select = document.getElementById('cryptoCoinSelect');
    select.value = coinId;
    await onCryptoSelectChange();
    openModal('buyCryptoModal');
}

async function onCryptoSelectChange() {
    const select = document.getElementById('cryptoCoinSelect');
    const coinId = select.value;

    if (!coinId) {
        document.getElementById('cryptoCurrentPrice').value = '';
        document.getElementById('cryptoCoinId').value = '';
        document.getElementById('cryptoCoinSymbol').value = '';
        return;
    }

    // Get current price
    try {
        const res = await fetch(`${API_BASE}/crypto_prices_extended?coins=${coinId}`);
        const data = await res.json();
        const rate = getRate();

        if (data[coinId]) {
            const price = data[coinId].usd * rate;
            document.getElementById('cryptoCurrentPrice').value = formatCurrency(price);
            document.getElementById('cryptoCoinId').value = coinId;

            // Extract symbol from select text
            const selectedText = select.options[select.selectedIndex].text;
            const symbolMatch = selectedText.match(/\(([^)]+)\)/);
            document.getElementById('cryptoCoinSymbol').value = symbolMatch ? symbolMatch[1] : coinId.toUpperCase();
        }
    } catch (e) {
        console.error("Failed to fetch price:", e);
    }
}

function calculateCryptoFields(changedField) {
    const priceInput = document.getElementById('cryptoPricePerCoin');
    const qtyInput = document.getElementById('cryptoQuantity');
    const amountInput = document.getElementById('cryptoTotalAmount');
    const currentPriceText = document.getElementById('cryptoCurrentPrice').value;

    // Parse current price from formatted string
    const currentPriceMatch = currentPriceText.match(/[\d.,]+/);
    const currentPrice = currentPriceMatch ? parseFloat(currentPriceMatch[0].replace(/,/g, '')) : 0;

    const price = parseFloat(priceInput.value) || currentPrice || 0;
    const qty = parseFloat(qtyInput.value) || 0;
    const amount = parseFloat(amountInput.value) || 0;

    if (changedField === 'price') {
        if (price > 0 && qty > 0) {
            amountInput.value = (price * qty).toFixed(2);
        } else if (price > 0 && amount > 0) {
            qtyInput.value = (amount / price).toFixed(8);
        }
    } else if (changedField === 'quantity') {
        if (qty > 0 && price > 0) {
            amountInput.value = (price * qty).toFixed(2);
        } else if (qty > 0 && amount > 0) {
            priceInput.value = (amount / qty).toFixed(8);
        }
    } else if (changedField === 'amount') {
        if (amount > 0 && qty > 0) {
            priceInput.value = (amount / qty).toFixed(8);
        } else if (amount > 0 && price > 0) {
            qtyInput.value = (amount / price).toFixed(8);
        }
    }
}

async function submitBuyCrypto(e) {
    e.preventDefault();
    const rate = getRate();

    const coinId = document.getElementById('cryptoCoinId').value;
    const coinName = document.getElementById('cryptoCoinSelect').options[document.getElementById('cryptoCoinSelect').selectedIndex].text;
    const symbol = document.getElementById('cryptoCoinSymbol').value;
    const customPrice = parseFloat(document.getElementById('cryptoPricePerCoin').value);
    const quantity = parseFloat(document.getElementById('cryptoQuantity').value);
    const totalAmount = parseFloat(document.getElementById('cryptoTotalAmount').value);

    if (!coinId) {
        alert("Please select a coin");
        return;
    }

    // Convert to USD
    const amountUSD = totalAmount / rate;

    const data = {
        name: coinName,
        type: 'crypto',
        quantity: quantity,
        value: amountUSD,
        ticker: symbol
    };

    await fetch(`${API_BASE}/add_asset`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(data)
    });

    closeModal('buyCryptoModal');
    loadCryptoPage();
    loadSummary();
    initChart();
    e.target.reset();
}

async function refreshCryptoPrices() {
    if (!confirm("Refresh crypto prices with live market data?")) return;

    try {
        // Get all crypto assets
        const res = await fetch(`${API_BASE}/assets`);
        const all_assets = await res.json();
        const cryptoAssets = all_assets.filter(a => a.type === 'crypto');

        if (cryptoAssets.length === 0) {
            alert("No crypto holdings to refresh");
            return;
        }

        // For each crypto, fetch live price and update
        let updated = 0;
        for (const crypto of cryptoAssets) {
            // Try to match coin by name/symbol with our known coins
            const coinId = findCoinId(crypto.name, crypto.ticker);

            if (coinId) {
                const priceRes = await fetch(`${API_BASE}/crypto_prices_extended?coins=${coinId}`);
                const priceData = await priceRes.json();

                if (priceData[coinId]) {
                    const newPrice = priceData[coinId].usd;
                    const newValue = newPrice * crypto.quantity;

                    // Update asset value
                    await fetch(`${API_BASE}/update_asset_value`, {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({ id: crypto.id, value: newValue })
                    });

                    updated++;
                }
            }
        }

        alert(`Updated ${updated} crypto asset(s)!`);
        loadCryptoPage();
        loadSummary();
        initChart();

    } catch (e) {
        alert("Failed to refresh prices: " + e.message);
    }
}

function findCoinId(name, symbol) {
    // Simple matching logic
    const allCoins = [...POPULAR_COINS, ...STABLECOINS];
    const nameLower = name.toLowerCase();
    const symbolLower = (symbol || '').toLowerCase();

    // Try exact match first
    for (const coinId of allCoins) {
        if (coinId === nameLower || coinId.includes(nameLower) || nameLower.includes(coinId)) {
            return coinId;
        }
    }

    // Try symbol match
    const symbolMap = {
        'btc': 'bitcoin', 'eth': 'ethereum', 'bnb': 'binancecoin', 'sol': 'solana',
        'xrp': 'ripple', 'ada': 'cardano', 'doge': 'dogecoin', 'dot': 'polkadot',
        'avax': 'avalanche-2', 'usdt': 'tether', 'usdc': 'usd-coin', 'busd': 'binance-usd', 'dai': 'dai'
    };

    return symbolMap[symbolLower] || null;
}


// Calendar Logic
async function renderCalendar() {
    const year = currentCalendarDate.getFullYear();
    const month = currentCalendarDate.getMonth();

    // Set Header
    const months = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
    document.getElementById('calendar-month').innerText = `${months[month]} ${year}`;

    // Fetch transactions for this month (optimization: fetch all for now or range)
    // For simplicity, we fetch ALL and filter in JS. For production, add date range API.
    const res = await fetch(`${API_BASE}/transactions?limit=all`);
    const allTxs = await res.json();
    const rate = getRate();

    // Filter for current month
    const monthTxs = allTxs.filter(tx => {
        const d = new Date(tx.date);
        return d.getMonth() === month && d.getFullYear() === year;
    });

    // Group by Day
    const dayData = {};
    monthTxs.forEach(tx => {
        const day = new Date(tx.date).getDate();
        if (!dayData[day]) dayData[day] = { income: 0, expense: 0, savings: 0, txs: [] };
        if (tx.type === 'income') dayData[day].income += tx.amount;
        if (tx.type === 'expense') dayData[day].expense += tx.amount;
        if (tx.type === 'saving') dayData[day].savings += tx.amount;
        dayData[day].txs.push(tx);
    });

    const grid = document.getElementById('calendar-grid');
    grid.innerHTML = '';

    // Headers
    const daysShort = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
    daysShort.forEach(d => {
        const div = document.createElement('div');
        div.innerText = d;
        div.style.textAlign = 'center';
        div.style.color = 'var(--text-muted)';
        div.style.marginBottom = '0.5rem';
        grid.appendChild(div);
    });

    // Days
    const firstDay = new Date(year, month, 1).getDay();
    const daysInMonth = new Date(year, month + 1, 0).getDate();

    // Empty slots
    for (let i = 0; i < firstDay; i++) {
        grid.appendChild(document.createElement('div'));
    }

    // Days
    for (let i = 1; i <= daysInMonth; i++) {
        const div = document.createElement('div');
        div.style.background = 'rgba(255,255,255,0.05)';
        div.style.minHeight = '80px';
        div.style.borderRadius = '8px';
        div.style.padding = '5px';
        div.style.cursor = 'pointer';
        div.style.border = '1px solid transparent';
        div.onclick = () => showDayDetails(i, dayData[i]);

        // Highlight today
        const today = new Date();
        if (year === today.getFullYear() && month === today.getMonth() && i === today.getDate()) {
            div.style.border = '1px solid var(--primary)';
        }

        div.innerHTML = `<div style="text-align: right; color: var(--text-muted); font-size: 0.8rem;">${i}</div>`;

        if (dayData[i]) {
            if (dayData[i].income > 0) div.innerHTML += `<div style="font-size: 0.7rem; color: var(--success);">+${formatCurrency(dayData[i].income * rate)}</div>`;
            if (dayData[i].expense > 0) div.innerHTML += `<div style="font-size: 0.7rem; color: var(--danger);">- ${formatCurrency(dayData[i].expense * rate)}</div>`;
            if (dayData[i].savings > 0) div.innerHTML += `<div style="font-size: 0.7rem; color: var(--accent);">S: ${formatCurrency(dayData[i].savings * rate)}</div>`;
        }

        grid.appendChild(div);
    }
}

function changeMonth(offset) {
    currentCalendarDate.setMonth(currentCalendarDate.getMonth() + offset);
    renderCalendar();
    document.getElementById('day-details').style.display = 'none';
}

function showDayDetails(day, data) {
    const container = document.getElementById('day-details');
    const title = document.getElementById('selected-date');
    const content = document.getElementById('day-transactions');
    const rate = getRate();

    const year = currentCalendarDate.getFullYear();
    const month = currentCalendarDate.getMonth(); // 0-indexed
    const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

    title.innerText = `Activity for ${months[month]} ${day}, ${year}`;
    container.style.display = 'block';

    if (!data || !data.txs.length) {
        content.innerHTML = '<p style="color: grey">No activity recorded.</p>';
        return;
    }

    let html = '<table class="table"><thead><tr><th>Type</th><th>Cat</th><th>Desc</th><th>Amt</th></tr></thead><tbody>';
    data.txs.forEach(tx => {
        html += `<tr>
            <td data-label="Type">${tx.type.toUpperCase()}</td>
            <td data-label="Category">${tx.category}</td>
            <td data-label="Description">${tx.description || '-'}</td>
            <td data-label="Amount" class="amount ${tx.type}">${formatCurrency(tx.amount * rate)}</td>
        </tr>`;
    });
    html += '</tbody></table>';
    content.innerHTML = html;
}

// Full Transaction Page
async function loadFullTransactions() {
    const res = await fetch(`${API_BASE}/transactions?limit=all`);
    const transactions = await res.json();
    const rate = getRate();

    const tbody = document.getElementById('full-tx-table-body');
    tbody.innerHTML = '';

    transactions.forEach(tx => {
        const tr = document.createElement('tr');
        tr.innerHTML = `
            <td style="text-align: center;" data-label="Select">
                <input type="checkbox" class="tx-checkbox" data-tx-id="${tx.id}" onchange="updateSelectedCount()" style="cursor: pointer;">
            </td>
            <td data-label="Date">${tx.date}</td>
            <td data-label="Type">${tx.type.toUpperCase()}</td>
            <td data-label="Category">${tx.category}</td>
            <td data-label="Description">${tx.description || '-'}</td>
            <td data-label="Amount" class="amount ${tx.type}">${formatCurrency(tx.amount * rate)}</td>
            <td data-label="Actions">
                <button class="btn" style="padding: 0.2rem 0.5rem; font-size: 0.8rem; background: var(--danger); color: white;" onclick="deleteTransaction(${tx.id})">Del</button>
            </td>
        `;
        tbody.appendChild(tr);
    });

    // Reset selection state
    document.getElementById('selectAllTx').checked = false;
    updateSelectedCount();
}

function toggleAllTransactions() {
    const selectAll = document.getElementById('selectAllTx');
    const checkboxes = document.querySelectorAll('.tx-checkbox');

    checkboxes.forEach(checkbox => {
        checkbox.checked = selectAll.checked;
    });

    updateSelectedCount();
}

function updateSelectedCount() {
    const checkboxes = document.querySelectorAll('.tx-checkbox:checked');
    const count = checkboxes.length;
    const deleteBtn = document.getElementById('deleteSelectedBtn');
    const countSpan = document.getElementById('selectedCount');

    countSpan.innerText = count;

    if (count > 0) {
        deleteBtn.style.display = 'block';
    } else {
        deleteBtn.style.display = 'none';
    }
}

async function deleteSelectedTransactions() {
    const checkboxes = document.querySelectorAll('.tx-checkbox:checked');

    if (checkboxes.length === 0) {
        alert("Please select transactions to delete");
        return;
    }

    if (!confirm(`Are you sure you want to delete ${checkboxes.length} transaction(s)? This action cannot be undone.`)) {
        return;
    }

    const ids = Array.from(checkboxes).map(cb => parseInt(cb.dataset.txId));

    try {
        const res = await fetch(`${API_BASE}/delete_transactions`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ ids: ids })
        });

        const result = await res.json();

        if (result.status === 'success') {
            alert(`Successfully deleted ${result.deleted} transaction(s)!`);
            loadFullTransactions();
            loadSummary();
            loadTransactions(); // Refresh dashboard widget
        } else {
            alert("Error: " + result.message);
        }
    } catch (e) {
        alert("Failed to delete transactions: " + e.message);
    }
}

async function deleteTransaction(id) {
    if (!confirm("Are you sure you want to delete this transaction?")) return;

    try {
        await fetch(`${API_BASE}/delete_transaction/${id}`, { method: 'DELETE' });
        loadFullTransactions();
        loadSummary();
        loadTransactions(); // Refresh dashboard widget
    } catch (e) {
        alert("Delete failed: " + e.message);
    }
}


// Assets Page
async function loadAssetsPage() {
    try {
        const res = await fetch(`${API_BASE}/assets`);
        const assets = await res.json();
        const rate = getRate();

        const container = document.getElementById('assets-grid');

        // Group
        const groups = {};
        assets.forEach(a => {
            if (!groups[a.type]) groups[a.type] = [];
            groups[a.type].push(a);
        });

        // Build HTML string first
        let fullHtml = '';

        Object.keys(groups).forEach(type => {
            const typeAssets = groups[type];

            let html = `<div class="card">
                <h3>${type.replace('_', ' ').toUpperCase()}</h3>
                <div style="overflow-x: auto;">
                <table class="table">
                    <thead><tr><th>Name</th><th>Qty</th><th>Value</th><th>Actions</th></tr></thead>
                    <tbody>`;

            typeAssets.forEach(a => {
                // Cash funds cannot be "sold" as they are already cash.
                // We show them in the list so users can see/delete them, but hide the Sell button.
                const isCash = a.type === 'cash_fund';
                const sellBtn = isCash ?
                    `<button class="btn" style="padding: 0.2rem 0.5rem; font-size: 0.8rem; background: #555; color: #aaa; margin-right: 5px; cursor: not-allowed; opacity: 0.5;" disabled>Cash</button>` :
                    `<button class="btn" style="padding: 0.2rem 0.5rem; font-size: 0.8rem; background: var(--success); color: #000; margin-right: 5px;" onclick="window.sellAsset(${a.id})">Sell</button>`;

                html += `<tr>
                    <td data-label="Name">${a.name}</td>
                    <td data-label="Qty">${a.quantity}</td>
                    <td data-label="Value">${formatCurrency(a.current_value * rate)}</td>
                    <td data-label="Actions">
                        ${sellBtn}
                        <button class="btn" style="padding: 0.2rem 0.5rem; font-size: 0.8rem; background: var(--danger); color: white;" onclick="window.deleteAsset(${a.id})">Del</button>
                    </td>
                </tr>`;
            });

            html += `</tbody></table></div></div>`;
            fullHtml += html;
        });

        if (fullHtml === '') {
            container.innerHTML = '<div class="card"><h3>No Assets Found</h3><p style="color: grey">Add an asset to see it here.</p></div>';
        } else {
            container.innerHTML = fullHtml;
        }

    } catch (e) {
        console.error("Error loading assets:", e);
        document.getElementById('assets-grid').innerHTML = '<div class="card">Error loading assets.</div>';
    }
}

// Debts Page
async function loadDebtsPage() {
    const res = await fetch(`${API_BASE}/debts`);
    const debts = await res.json();
    const rate = getRate();

    const lentList = document.getElementById('lent-list');
    const borrowedList = document.getElementById('borrowed-list');

    lentList.innerHTML = '';
    borrowedList.innerHTML = '';

    const createTable = (items) => {
        if (items.length === 0) return '<p style="color: grey; padding: 1rem;">No entries.</p>';
        let html = '<table class="table"><thead><tr><th>Name</th><th>Amount</th><th>Note</th><th>Action</th></tr></thead><tbody>';
        items.forEach(d => {
            html += `<tr>
                <td data-label="Name">${d.name}</td>
                <td data-label="Amount" style="color: var(--primary); font-weight: bold;">${formatCurrency(d.amount * rate)}</td>
                <td data-label="Note" style="color: var(--text-muted); font-size: 0.9rem;">${d.description || '-'}</td>
                <td data-label="Action"><button class="btn" style="padding: 0.2rem 0.5rem; font-size: 0.8rem; background: var(--danger); color: white;" onclick="window.deleteDebt(${d.id})">Del</button></td>
            </tr>`;
        });
        html += '</tbody></table>';
        return html;
    };

    const lent = debts.filter(d => d.type === 'lent');
    const borrowed = debts.filter(d => d.type === 'borrowed');

    lentList.innerHTML = createTable(lent);
    borrowedList.innerHTML = createTable(borrowed);
}

async function submitDebt(e) {
    e.preventDefault();
    const rate = getRate();
    const amountVal = parseFloat(document.getElementById('debtAmount').value);
    const amountUSD = amountVal / rate; // Store in USD

    const data = {
        type: document.getElementById('debtType').value,
        name: document.getElementById('debtName').value,
        amount: amountUSD,
        description: document.getElementById('debtDesc').value
    };

    await fetch(`${API_BASE}/add_debt`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(data)
    });

    closeModal('debtModal');
    loadDebtsPage();
    loadSummary(); // Update Net Worth
    e.target.reset();
}

window.deleteDebt = async function (id) {
    if (!confirm("Delete this entry?")) return;
    await fetch(`${API_BASE}/delete_debt/${id}`, { method: 'DELETE' });
    loadDebtsPage();
    loadSummary();
}

// Make globally accessible
window.deleteAsset = async function (id) {
    if (!confirm("Are you sure you want to delete this asset? This action cannot be undone.")) return;

    try {
        await fetch(`${API_BASE}/delete_asset/${id}`, { method: 'DELETE' });
        loadAssetsPage();
        loadSummary();
        initChart();
        if (document.getElementById('investments-page').style.display === 'block') loadInvestmentsPage();
    } catch (e) {
        alert("Delete failed");
    }
}

window.sellAsset = async function (id) {
    try {
        // Fetch asset details
        const res = await fetch(`${API_BASE}/assets`);
        const assets = await res.json();
        const asset = assets.find(a => a.id === id);

        if (!asset) {
            alert("Asset not found");
            return;
        }

        const rate = getRate();

        // Populate modal
        document.getElementById('sellAssetId').value = id;
        document.getElementById('sellAssetName').value = asset.name;
        document.getElementById('sellAssetAvailable').value = asset.quantity;

        // Calculate price per unit
        const pricePerUnit = asset.current_value / (asset.quantity || 1);
        const pricePerUnitDisplay = pricePerUnit * rate;
        document.getElementById('sellMarketPrice').value = formatCurrency(pricePerUnitDisplay);

        // Set default quantity to max
        document.getElementById('sellQuantity').value = asset.quantity;
        document.getElementById('sellQuantity').max = asset.quantity;
        document.getElementById('sellCustomPrice').value = '';

        // Store price per unit for calculation
        document.getElementById('sellQuantity').dataset.pricePerUnit = pricePerUnit;

        // Calculate initial proceeds
        updateSellProceeds();

        // Open modal
        openModal('sellAssetModal');

        // Add event listeners for real-time calculation
        document.getElementById('sellQuantity').oninput = updateSellProceeds;
        document.getElementById('sellCustomPrice').oninput = updateSellProceeds;

    } catch (e) {
        alert("Failed to load asset details: " + e.message);
    }
}

function updateSellProceeds() {
    const rate = getRate();
    const quantity = parseFloat(document.getElementById('sellQuantity').value) || 0;
    const customPrice = parseFloat(document.getElementById('sellCustomPrice').value);
    const pricePerUnit = parseFloat(document.getElementById('sellQuantity').dataset.pricePerUnit);

    let proceeds;
    if (customPrice && customPrice > 0) {
        // Use custom price (in display currency)
        const customPriceUSD = customPrice / rate;
        proceeds = quantity * customPriceUSD * rate;
    } else {
        // Use market price
        proceeds = quantity * pricePerUnit * rate;
    }

    document.getElementById('sellEstimatedProceeds').innerText = formatCurrency(proceeds);
}

async function submitSellAsset(e) {
    e.preventDefault();

    const id = document.getElementById('sellAssetId').value;
    const quantity = parseFloat(document.getElementById('sellQuantity').value);
    const customPriceDisplay = parseFloat(document.getElementById('sellCustomPrice').value);
    const rate = getRate();

    // Convert custom price to USD if provided
    let customPriceUSD = null;
    if (customPriceDisplay && customPriceDisplay > 0) {
        customPriceUSD = customPriceDisplay / rate;
    }

    const data = {
        quantity: quantity,
        price: customPriceUSD
    };

    try {
        const res = await fetch(`${API_BASE}/sell_asset/${id}`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(data)
        });

        const result = await res.json();

        if (result.status === 'success') {
            const proceeds = result.amount * rate;
            const priceStr = customPriceUSD ? `at custom price ${formatCurrency(customPriceDisplay)}` : 'at market price';
            alert(`Successfully sold ${result.quantity} units of ${result.name} ${priceStr} for ${formatCurrency(proceeds)}!`);

            closeModal('sellAssetModal');
            loadAssetsPage();
            loadSummary();
            loadTransactions();
            initChart();

            // Refresh investments page if visible
            if (document.getElementById('investments-page').style.display === 'block') {
                loadInvestmentsPage();
            }
        } else {
            alert("Error: " + result.message);
        }
    } catch (e) {
        alert("Sell failed: " + e.message);
    }
}

// Investments Page
async function loadInvestmentsPage() {
    try {
        const res = await fetch(`${API_BASE}/assets`);
        const all_assets = await res.json();
        const rate = getRate();

        // Filter for stocks, mutual funds, and SIPs
        const investments = all_assets.filter(a => a.type === 'stock' || a.type === 'mutual_fund' || a.type === 'sip');

        const container = document.getElementById('investments-list');

        if (investments.length === 0) {
            container.innerHTML = '<p style="color: var(--text-muted); padding: 2rem; text-align: center;">No investments found. Click "Quick Invest" to add one.</p>';
            return;
        }

        let html = '<table class="table"><thead><tr><th>Name</th><th>Type</th><th>Ticker</th><th>Qty</th><th>Current Value</th><th>Cost Basis</th><th>Gain/Loss</th><th>Actions</th></tr></thead><tbody>';

        investments.forEach(inv => {
            const currentVal = inv.current_value * rate;
            const costBasis = (inv.purchase_price || 0) * rate;
            const gainLoss = currentVal - costBasis;
            const gainLossPct = costBasis > 0 ? ((gainLoss / costBasis) * 100).toFixed(2) : 0;
            const gainLossColor = gainLoss >= 0 ? 'var(--success)' : 'var(--danger)';

            html += `<tr onclick="loadAssetDetails(${inv.id})" style="cursor: pointer;">
                <td data-label="Name"><b>${inv.name}</b></td>
                <td data-label="Type">${inv.type.toUpperCase().replace('_', ' ')}</td>
                <td data-label="Ticker" style="color: var(--text-muted); font-size: 0.9rem;">${inv.ticker || '—'}</td>
                <td data-label="Qty">${inv.quantity}</td>
                <td data-label="Current Value">${formatCurrency(currentVal)}</td>
                <td data-label="Cost Basis">${formatCurrency(costBasis)}</td>
                <td data-label="Gain/Loss" style="color: ${gainLossColor}; font-weight: bold;">${formatCurrency(gainLoss)} (${gainLossPct}%)</td>
                <td data-label="Actions">
                    <button class="btn" style="padding: 0.2rem 0.5rem; font-size: 0.8rem; background: var(--success); color: #000; margin-right: 5px;" onclick="event.stopPropagation(); window.sellAsset(${inv.id})">Sell</button>
                    <button class="btn" style="padding: 0.2rem 0.5rem; font-size: 0.8rem; background: var(--danger); color: white;" onclick="event.stopPropagation(); window.deleteAsset(${inv.id})">Del</button>
                </td>
            </tr>`;
        });

        html += '</tbody></table>';
        container.innerHTML = html;

    } catch (e) {
        console.error("Error loading investments:", e);
        document.getElementById('investments-list').innerHTML = '<div>Error loading investments.</div>';
    }
}

async function refreshPrices() {
    if (!confirm("This will fetch live prices for all stocks and mutual funds. Continue?")) return;

    try {
        const res = await fetch(`${API_BASE}/refresh_investments`, { method: 'POST' });
        const result = await res.json();

        if (result.status === 'success') {
            alert(`Successfully updated ${result.updated} investment(s)!`);
            loadInvestmentsPage();
            loadSummary();
            initChart();
        } else {
            alert("Error refreshing prices.");
        }
    } catch (e) {
        alert("Failed to refresh prices: " + e.message);
    }
}

function openQuickInvest() {
    // Load existing investments into dropdown
    loadInvestmentOptions();
    // Default to today
    document.getElementById('investDate').value = new Date().toISOString().split('T')[0];
    openModal('quickInvestModal');
}

async function loadInvestmentOptions() {
    const res = await fetch(`${API_BASE}/assets`);
    const all_assets = await res.json();
    const investments = all_assets.filter(a => a.type === 'stock' || a.type === 'mutual_fund' || a.type === 'sip');

    const select = document.getElementById('investAssetSelect');
    select.innerHTML = '<option value="new">+ New Investment</option>';

    investments.forEach(inv => {
        const opt = document.createElement('option');
        opt.value = inv.id;
        opt.dataset.name = inv.name;
        opt.dataset.type = inv.type;
        opt.dataset.ticker = inv.ticker || '';
        opt.innerText = `${inv.name} (${inv.type.toUpperCase().replace('_', ' ')})`;
        select.appendChild(opt);
    });

    // Trigger display update for the default "new" selection
    onInvestSelectChange();
}

function onInvestSelectChange() {
    const select = document.getElementById('investAssetSelect');
    const newFields = document.getElementById('newInvestFields');

    if (select.value === 'new') {
        newFields.style.display = 'grid';
        // Clear fields
        document.getElementById('investName').value = '';
        document.getElementById('investType').value = 'mutual_fund';
        document.getElementById('investTicker').value = '';
        toggleInvestTicker();
    } else {
        // Hide new fields for existing investments
        newFields.style.display = 'none';
    }
}

function toggleInvestTicker() {
    const type = document.getElementById('investType').value;
    const tickerField = document.getElementById('investTickerField');

    if (type === 'stock' || type === 'mutual_fund' || type === 'sip') {
        tickerField.style.display = 'block';
    } else {
        tickerField.style.display = 'none';
    }
}

// Smart calculation for invest fields (Price × Quantity = Amount)
function calculateInvestFields(changedField) {
    const priceInput = document.getElementById('investPricePerUnit');
    const qtyInput = document.getElementById('investQty');
    const amountInput = document.getElementById('investAmount');

    const price = parseFloat(priceInput.value) || 0;
    const qty = parseFloat(qtyInput.value) || 0;
    const amount = parseFloat(amountInput.value) || 0;

    // Calculate based on which field was changed
    if (changedField === 'price') {
        // User entered price
        if (price > 0 && qty > 0) {
            // Calculate amount: Price × Quantity
            amountInput.value = (price * qty).toFixed(2);
        } else if (price > 0 && amount > 0) {
            // Calculate quantity: Amount ÷ Price
            qtyInput.value = (amount / price).toFixed(4);
        }
    } else if (changedField === 'quantity') {
        // User entered quantity
        if (qty > 0 && price > 0) {
            // Calculate amount: Price × Quantity
            amountInput.value = (price * qty).toFixed(2);
        } else if (qty > 0 && amount > 0) {
            // Calculate price: Amount ÷ Quantity
            priceInput.value = (amount / qty).toFixed(2);
        }
    } else if (changedField === 'amount') {
        // User entered amount
        if (amount > 0 && qty > 0) {
            // Calculate price: Amount ÷ Quantity
            priceInput.value = (amount / qty).toFixed(2);
        } else if (amount > 0 && price > 0) {
            // Calculate quantity: Amount ÷ Price
            qtyInput.value = (amount / price).toFixed(4);
        }
    }
}

async function submitQuickInvest(e) {
    e.preventDefault();
    const rate = getRate();

    const select = document.getElementById('investAssetSelect');
    const amountVal = parseFloat(document.getElementById('investAmount').value);
    const amountUSD = amountVal / rate;
    const qtyVal = parseFloat(document.getElementById('investQty').value) || 0;

    let name, type, ticker;

    if (select.value === 'new') {
        // New Investment
        name = document.getElementById('investName').value;
        type = document.getElementById('investType').value;
        ticker = document.getElementById('investTicker').value;
    } else {
        // Existing Investment
        const opt = select.options[select.selectedIndex];
        name = opt.dataset.name;
        type = opt.dataset.type;
        ticker = opt.dataset.ticker;
    }

    const data = {
        name: name,
        type: type,
        ticker: ticker,
        amount: amountUSD,
        quantity: qtyVal,
        account_id: document.getElementById('investAccount').value,
        date: document.getElementById('investDate').value
    };

    await fetch(`${API_BASE}/invest`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(data)
    });

    closeModal('quickInvestModal');
    loadInvestmentsPage();
    loadSummary();
    initChart();
    e.target.reset();
}

function toggleTickerField() {
    const type = document.getElementById('assetType').value;
    const tickerField = document.getElementById('tickerField');

    if (type === 'stock' || type === 'mutual_fund' || type === 'sip' || type === 'crypto') {
        tickerField.style.display = 'block';
    } else {
        tickerField.style.display = 'none';
    }
}

// ============= ACCOUNT MANAGEMENT FUNCTIONS =============

async function loadAccountsPage() {
    const res = await fetch(`${API_BASE}/accounts`);
    const accounts = await res.json();
    const rate = getRate();

    const tbody = document.getElementById('accounts-table-body');
    tbody.innerHTML = '';

    accounts.forEach(acc => {
        const tr = document.createElement('tr');
        tr.innerHTML = `
            <td data-label="Name">${acc.name}</td>
            <td data-label="Type">${acc.type}</td>
            <td data-label="Balance" class="amount income">${formatCurrency(acc.balance * rate)}</td>
            <td data-label="Actions">
                <button class="btn" style="padding: 0.2rem 0.5rem; font-size: 0.8rem; background: var(--danger); color: white;" onclick="deleteAccount(${acc.id})">Delete</button>
            </td>
        `;
        tbody.appendChild(tr);
    });
}

async function submitAccount(e) {
    e.preventDefault();
    const rate = getRate();
    const data = {
        name: document.getElementById('accName').value,
        type: document.getElementById('accType').value,
        balance: parseFloat(document.getElementById('accBalance').value) / rate
    };

    await fetch(`${API_BASE}/add_account`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(data)
    });

    closeModal('addAccountModal');
    loadAccountsPage();
    loadAccountDropdowns();
    e.target.reset();
}

async function deleteAccount(id) {
    if (!confirm("Are you sure? This will also delete all transactions and assets associated with this account!")) return;

    const res = await fetch(`${API_BASE}/delete_account/${id}`, { method: 'DELETE' });
    const data = await res.json();
    if (data.status === 'success') {
        loadAccountsPage();
        loadAccountDropdowns();
        loadSummary();
    } else {
        alert(data.message);
    }
}

async function loadAccountDropdowns() {
    const res = await fetch(`${API_BASE}/accounts`);
    const accounts = await res.json();

    const dropdowns = document.querySelectorAll('.account-dropdown');
    dropdowns.forEach(dropdown => {
        const currentVal = dropdown.value;
        dropdown.innerHTML = '';
        accounts.forEach(acc => {
            const opt = document.createElement('option');
            opt.value = acc.id;
            opt.innerText = acc.name;
            dropdown.appendChild(opt);
        });
        if (currentVal) dropdown.value = currentVal;
    });
}

async function loadAssetDetails(assetId) {
    try {
        const res = await fetch(`${API_BASE}/asset_details/${assetId}`);
        const data = await res.json();
        const asset = data.asset;
        const history = data.history;
        const rate = getRate();

        showSection('asset-details');

        // Asset Identity
        document.getElementById('detail-asset-name').innerText = `${asset.name} (${asset.type.toUpperCase()})`;

        // Key Stats
        const currentTotal = asset.current_value * rate;
        const costBasis = (asset.purchase_price || 0) * rate;
        const profit = currentTotal - costBasis;
        const roi = costBasis > 0 ? (profit / costBasis * 100).toFixed(2) : 0;
        const pricePerUnit = asset.quantity > 0 ? (currentTotal / asset.quantity) : currentTotal;

        document.getElementById('detail-total-invested').innerText = formatCurrency(costBasis);
        document.getElementById('detail-current-value').innerText = formatCurrency(currentTotal);
        document.getElementById('detail-profit-loss').innerText = (profit >= 0 ? '+' : '') + formatCurrency(profit);
        document.getElementById('detail-profit-loss').style.color = profit >= 0 ? 'var(--success)' : 'var(--danger)';
        document.getElementById('detail-roi').innerText = `${roi}% Total Return`;
        document.getElementById('detail-avg-price').innerText = `Avg Cost: ${formatCurrency(costBasis / (asset.quantity || 1))}`;
        document.getElementById('detail-market-price').innerText = `Current: ${formatCurrency(pricePerUnit)}`;

        // Purchase History Table
        const historyTbody = document.getElementById('detail-history-list');
        historyTbody.innerHTML = '';
        history.forEach(tx => {
            const tr = document.createElement('tr');
            tr.innerHTML = `
                <td>${new Date(tx.date).toLocaleDateString()}</td>
                <td class="amount income">${formatCurrency(tx.amount * rate)}</td>
            `;
            historyTbody.appendChild(tr);
        });

        // Growth Chart
        if (assetGrowthChartInstance) {
            assetGrowthChartInstance.destroy();
            assetGrowthChartInstance = null;
        }

        const canvas = document.getElementById('assetGrowthChart');
        if (!canvas) return;
        const ctx = canvas.getContext('2d');

        // Calculate cumulative cost over time for the chart
        let cumulative = 0;
        const chartData = history.map(tx => {
            cumulative += tx.amount * rate;
            return { x: tx.date, y: cumulative };
        });

        // Add "Today" point (Current value)
        chartData.push({ x: new Date().toISOString().split('T')[0], y: currentTotal });

        assetGrowthChartInstance = new Chart(ctx, {
            type: 'line',
            data: {
                datasets: [{
                    label: 'Portfolio Value',
                    data: chartData,
                    borderColor: 'rgb(124, 77, 255)',
                    backgroundColor: 'rgba(124, 77, 255, 0.1)',
                    fill: true,
                    tension: 0.4,
                    pointRadius: 4,
                    pointBackgroundColor: 'rgb(124, 77, 255)',
                    borderWidth: 3
                }]
            },
            options: {
                responsive: true,
                maintainAspectRatio: false,
                scales: {
                    x: {
                        type: 'time',
                        display: true,
                        time: { unit: 'day' },
                        grid: { display: false },
                        ticks: { color: 'rgba(255,255,255,0.5)' }
                    },
                    y: {
                        beginAtZero: false,
                        grid: { color: 'rgba(255,255,255,0.05)' },
                        ticks: {
                            color: 'rgba(255,255,255,0.5)',
                            callback: value => formatCurrency(value)
                        }
                    }
                },
                plugins: {
                    legend: { display: false },
                    tooltip: {
                        callbacks: {
                            label: context => ` Value: ${formatCurrency(context.parsed.y)}`
                        }
                    }
                }
            }
        });

    } catch (e) {
        console.error("Error loading asset details:", e);
    }
}

// Auth Logic
async function checkUserStatus() {
    try {
        const res = await fetch('/api/user_status');
        return await res.json();
    } catch (e) {
        return { logged_in: false };
    }
}

function openAuthOverlay() {
    document.getElementById('authOverlay').style.display = 'flex';
}

function toggleAuthForm(mode) {
    if (mode === 'register') {
        document.getElementById('loginFormSection').style.display = 'none';
        document.getElementById('registerFormSection').style.display = 'block';
    } else {
        document.getElementById('loginFormSection').style.display = 'block';
        document.getElementById('registerFormSection').style.display = 'none';
    }
}

async function handleLogin(e) {
    e.preventDefault();
    const username = document.getElementById('loginUsername').value;
    const password = document.getElementById('loginPassword').value;

    const res = await fetch('/api/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username, password })
    });

    const data = await res.json();
    if (data.status === 'success') {
        document.getElementById('authOverlay').style.display = 'none';
        location.reload(); // Refresh to load user data
    } else {
        alert(data.message);
    }
}

async function handleRegister(e) {
    e.preventDefault();
    const username = document.getElementById('regUsername').value;
    const password = document.getElementById('regPassword').value;
    const confirm = document.getElementById('regConfirmPassword').value;

    if (password !== confirm) {
        alert("Passwords do not match");
        return;
    }

    const res = await fetch('/api/register', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username, password })
    });

    const data = await res.json();
    if (data.status === 'success') {
        document.getElementById('authOverlay').style.display = 'none';
        location.reload();
    } else {
        alert(data.message);
    }
}

async function logout() {
    await fetch('/api/logout', { method: 'POST' });
    location.reload();
}

// Global Fetch Interceptor for 401
const originalFetch = window.fetch;
window.fetch = async (...args) => {
    const response = await originalFetch(...args);
    if (response.status === 401) {
        openAuthOverlay();
    }
    return response;
};

// Capital Management & Clients
async function loadClients() {
    const res = await fetch('/api/clients');
    const clients = await res.json();
    const tbody = document.getElementById('clients-table-body');
    const selector = document.getElementById('clientSelector');

    tbody.innerHTML = '';
    // Keep personal option
    selector.innerHTML = '<option value="">Personal Portfolio</option>';

    clients.forEach(c => {
        const tr = document.createElement('tr');
        const slPct = c.monthly_stop_loss_pct ? `${c.monthly_stop_loss_pct}%` : 'No Limit';

        let progressHtml = 'N/A';
        if (c.target_amount > 0) {
            const progress = (c.current_valuation / c.target_amount * 100).toFixed(1);
            const color = progress >= 100 ? 'var(--success)' : 'var(--accent)';
            progressHtml = `
                <div style="width: 100px; background: rgba(255,255,255,0.1); height: 8px; border-radius: 4px; overflow: hidden; margin-bottom: 4px;">
                    <div style="width: ${Math.min(progress, 100)}%; background: ${color}; height: 100%;"></div>
                </div>
                <div style="font-size: 0.7rem; color: ${color};">${progress}% of Goal</div>
            `;
        }

        const statusClass = c.status === 'frozen' ? 'down' : '';
        tr.innerHTML = `
            <td><b>${c.name}</b></td>
            <td>${c.risk_profile}</td>
            <td>${c.investment_duration_months} Months</td>
            <td style="color: var(--danger)">${slPct}</td>
            <td>${progressHtml}</td>
            <td><span class="trend ${statusClass}">${c.status.toUpperCase()}</span></td>
            <td>
                <button class="btn" style="padding: 0.3rem 0.5rem; font-size: 0.8rem;" onclick="switchClientContext(${c.id})">Manage</button>
            </td>
        `;
        tbody.appendChild(tr);

        const opt = document.createElement('option');
        opt.value = c.id;
        opt.innerText = `Client: ${c.name}`;
        selector.appendChild(opt);
    });

    // Set selector value
    const status = await checkUserStatus();
    if (status.viewing_client_id) selector.value = status.viewing_client_id;
}

async function submitClient(e) {
    e.preventDefault();
    const data = {
        name: document.getElementById('clName').value,
        risk_profile: document.getElementById('clRisk').value,
        target_min: document.getElementById('clTargetMin').value,
        target_max: document.getElementById('clTargetMax').value,
        stop_loss_pct: document.getElementById('clStopLossPct').value,
        target_amount: document.getElementById('clTargetAmount').value,
        duration_months: document.getElementById('clDurationMonths').value
    };

    await fetch('/api/clients', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(data)
    });

    closeModal('addClientModal');
    loadClients();
}

async function updateClientContext() {
    const clientId = document.getElementById('clientSelector').value;
    await switchClientContext(clientId);
}

async function switchClientContext(clientId) {
    await fetch('/api/switch_client', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ client_id: clientId || null })
    });

    // Refresh all data
    location.reload();
}

// FIRE Goals Logic
async function submitFireGoal(e) {
    if (e) e.preventDefault();
    const name = document.getElementById('fireName').value;
    const description = document.getElementById('fireDescription').value;
    const targetDisplay = parseFloat(document.getElementById('fireTargetAmount').value);
    const currentDisplay = parseFloat(document.getElementById('fireCurrentSaved').value) || 0;
    const date = document.getElementById('fireTargetDate').value;

    // Convert from current currency to USD for storage
    const rate = getRate();
    const targetUSD = targetDisplay / rate;
    const currentUSD = currentDisplay / rate;

    try {
        await fetch('/api/fire_goals', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ name, description, target_amount: targetUSD, current_saved: currentUSD, target_date: date })
        });
        closeModal('addFireGoalModal');
        document.getElementById('fireGoalForm').reset(); // Clear form
        loadDisciplineReport(); // Refresh page
    } catch (err) {
        console.error("Error saving goal", err);
    }
}

async function deleteFireGoal(id) {
    if (!confirm("Delete this goal?")) return;
    await fetch(`/api/delete_fire_goal/${id}`, { method: 'DELETE' });
    loadDisciplineReport();
}

// Wealth Discipline / Road to Freedom Layer (SIMPLIFIED)
let disciplineChart = null;
async function loadDisciplineReport() {
    console.log("Loading Freedom Targets...");
    try {
        const rate = getRate();

        // 1. Get Summary Data for Net Worth
        const summaryRes = await fetch('/api/summary');
        if (!summaryRes.ok) {
            throw new Error("Failed to fetch summary");
        }
        const summary = await summaryRes.json();
        const currentNetWorth = summary.net_worth || 0;

        console.log("Net Worth:", currentNetWorth, "Rate:", rate);

        // Display Net Worth
        const nwDisplay = document.getElementById('current-net-worth-display');
        if (nwDisplay) {
            nwDisplay.innerText = formatCurrency(currentNetWorth * rate);
            console.log("Set net worth display to:", formatCurrency(currentNetWorth * rate));
        } else {
            console.error("current-net-worth-display element not found!");
        }

        // 2. Load and Render Custom Goals
        const goalsRes = await fetch('/api/fire_goals');
        const goals = await goalsRes.json();
        console.log("Loaded goals:", goals);

        const goalsContainer = document.getElementById('fire-goals-list');

        if (goalsContainer) {
            goalsContainer.innerHTML = ''; // Clear

            if (goals.length > 0) {
                goals.forEach(g => {
                    // If current_saved is 0 in DB, it implies tracking against total Net Worth
                    const saved = g.current_saved > 0 ? g.current_saved : currentNetWorth;
                    const pct = g.target_amount > 0 ? (saved / g.target_amount) * 100 : 0;

                    console.log(`Goal: ${g.name}, Saved: ${saved}, Target: ${g.target_amount}, Progress: ${pct}%`);

                    const goalEl = document.createElement('div');
                    goalEl.className = 'card';
                    goalEl.style.background = 'rgba(255,255,255,0.02)';
                    goalEl.style.padding = '1rem';
                    goalEl.innerHTML = `
                        <div style="display:flex; justify-content:space-between; align-items:center;">
                            <h4 style="margin:0;">${g.name}</h4>
                            <button onclick="deleteFireGoal(${g.id})" style="background:none; border:none; color:var(--text-muted); cursor:pointer; font-size:1.5rem;">&times;</button>
                        </div>
                        ${g.description ? `<div style="font-size:0.85rem; color:var(--text-muted); margin-top:0.5rem; font-style:italic;">${g.description}</div>` : ''}
                        <div style="font-size:1.5rem; font-weight:bold; margin-top:0.5rem; color:var(--accent);">
                            ${pct.toFixed(1)}%
                        </div>
                        <div style="width:100%; background:rgba(255,255,255,0.1); height:8px; border-radius:4px; margin:0.75rem 0;">
                            <div style="width:${Math.min(pct, 100)}%; height:100%; background:linear-gradient(90deg, var(--primary), var(--accent)); border-radius:4px; transition: width 0.5s ease;"></div>
                        </div>
                        <div style="font-size:0.85rem; color:var(--text-muted); display:flex; justify-content:space-between; margin-top:0.5rem;">
                            <span>Saved: ${formatCurrency(saved * rate)}</span>
                            <span>Goal: ${formatCurrency(g.target_amount * rate)}</span>
                        </div>
                        ${g.target_date ? `<div style="font-size:0.75rem; color:var(--text-muted); margin-top:0.25rem; text-align:right;">Target: ${g.target_date}</div>` : ''}
                    `;
                    goalsContainer.appendChild(goalEl);
                });
            } else {
                goalsContainer.innerHTML = `<div style="color:var(--text-muted); grid-column: 1 / -1; text-align:center; padding:2rem;">No targets set yet. Click "+ Add Target" to create your first freedom goal! 🎯</div>`;
            }
        } else {
            console.error("fire-goals-list element not found!");
        }

        console.log("Freedom Targets loaded successfully!");

    } catch (e) {
        console.error("Freedom Targets Error:", e);
        alert("Error loading Freedom targets: " + e.message);
    }
}


// Init
window.onload = async () => {
    // Register Service Worker
    if ('serviceWorker' in navigator) {
        navigator.serviceWorker
            .register('/static/sw.js')
            .then((reg) => console.log('Service Worker Registered 5', reg))
            .catch((err) => console.log('Service Worker Not Registered', err));
    }

    const status = await checkUserStatus();
    if (status.logged_in) {
        await initCurrency();
        await loadClients(); // This also populates the selector
        loadSummary();
        loadTransactions(); // Dashboard Widget
        loadAccountDropdowns();
        initChart();
    } else {
        openAuthOverlay();
    }
};
// Mobile Sidebar Toggle
function toggleSidebar() {
    const sidebar = document.getElementById('sidebar');
    sidebar.classList.toggle('active');
}

// Sidebar Auto-Close on Mobile
document.addEventListener('DOMContentLoaded', () => {
    const sidebar = document.getElementById('sidebar');
    const navLinks = sidebar.querySelectorAll('.nav-link');

    // Close sidebar when any nav link is clicked (mobile only check happens in CSS/layout conceptually, 
    // but here we just remove 'active' which is harmless on desktop)
    navLinks.forEach(link => {
        link.addEventListener('click', () => {
            if (window.innerWidth <= 992) {
                sidebar.classList.remove('active');
            }
        });
    });
});
