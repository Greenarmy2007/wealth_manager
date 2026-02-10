from flask import Flask, render_template, request, jsonify, session, redirect, url_for
import sqlite3
import datetime
import requests
import os
import functools
from pycoingecko import CoinGeckoAPI
from werkzeug.security import generate_password_hash, check_password_hash

app = Flask(__name__)
# Use environment variable for secret key in production, fallback to a secure default if not set
app.secret_key = os.environ.get('SECRET_KEY', 'wealth_discipline_key_2026_99xFR_fallback') 
cg = CoinGeckoAPI()
DB_NAME = "wealth.db"

import yfinance as yf

def init_db():
    conn = sqlite3.connect(DB_NAME)
    c = conn.cursor()
    
    # Users/Managers Table
    c.execute('''CREATE TABLE IF NOT EXISTS users
                 (id INTEGER PRIMARY KEY AUTOINCREMENT,
                  username TEXT UNIQUE NOT NULL,
                  password TEXT NOT NULL,
                  role TEXT DEFAULT 'manager')''')
    
    # Create default user if not exists
    c.execute("SELECT count(*) FROM users")
    if c.fetchone()[0] == 0:
        hashed_pw = generate_password_hash('guest_password')
        c.execute("INSERT INTO users (username, password, role) VALUES (?, ?, ?)", 
                  ('guest', hashed_pw, 'manager'))
        user_id = c.lastrowid
        # Create a default account for the guest
        c.execute("INSERT INTO accounts (name, type, balance, user_id) VALUES (?, ?, ?, ?)", 
                  ('Main Account', 'Cash', 0, user_id))

    # Clients Table (Managed by a specific user)
    c.execute('''CREATE TABLE IF NOT EXISTS clients
                 (id INTEGER PRIMARY KEY AUTOINCREMENT,
                  manager_id INTEGER,
                  name TEXT NOT NULL,
                  risk_profile TEXT,
                  target_return_min REAL,
                  target_return_max REAL,
                  monthly_stop_loss_pct REAL,
                  target_amount REAL DEFAULT 0,
                  investment_duration_months INTEGER DEFAULT 12,
                  status TEXT DEFAULT 'active',
                  FOREIGN KEY(manager_id) REFERENCES users(id))''')

    # Accounts
    c.execute('''CREATE TABLE IF NOT EXISTS accounts
                 (id INTEGER PRIMARY KEY AUTOINCREMENT,
                  name TEXT NOT NULL,
                  type TEXT,
                  balance REAL DEFAULT 0,
                  currency TEXT DEFAULT 'USD',
                  user_id INTEGER,
                  client_id INTEGER,
                  FOREIGN KEY(user_id) REFERENCES users(id),
                  FOREIGN KEY(client_id) REFERENCES clients(id))''')

    # Transactions
    c.execute('''CREATE TABLE IF NOT EXISTS transactions
                 (id INTEGER PRIMARY KEY AUTOINCREMENT,
                  date TEXT,
                  type TEXT,
                  category TEXT,
                  amount REAL,
                  description TEXT,
                  account_id INTEGER,
                  asset_id INTEGER,
                  user_id INTEGER,
                  client_id INTEGER,
                  is_leakage INTEGER DEFAULT 0,
                  realized_pnl REAL DEFAULT 0,
                  FOREIGN KEY(account_id) REFERENCES accounts(id),
                  FOREIGN KEY(asset_id) REFERENCES assets(id),
                  FOREIGN KEY(user_id) REFERENCES users(id),
                  FOREIGN KEY(client_id) REFERENCES clients(id))''')
    
    # Assets
    c.execute('''CREATE TABLE IF NOT EXISTS assets
                 (id INTEGER PRIMARY KEY AUTOINCREMENT,
                  name TEXT,
                  type TEXT,
                  quantity REAL,
                  current_value REAL,
                  purchase_price REAL,
                  ticker TEXT,
                  account_id INTEGER,
                  user_id INTEGER,
                  client_id INTEGER,
                  cost_basis REAL,
                  FOREIGN KEY(account_id) REFERENCES accounts(id),
                  FOREIGN KEY(user_id) REFERENCES users(id),
                  FOREIGN KEY(client_id) REFERENCES clients(id))''') 
    
    # Valuation History (For Drawdown & Performance Reports)
    c.execute('''CREATE TABLE IF NOT EXISTS valuation_history
                 (id INTEGER PRIMARY KEY AUTOINCREMENT,
                  client_id INTEGER,
                  user_id INTEGER,
                  date TEXT,
                  total_value REAL,
                  cash_balance REAL,
                  FOREIGN KEY(user_id) REFERENCES users(id),
                  FOREIGN KEY(client_id) REFERENCES clients(id))''')

    # Budget
    c.execute('''CREATE TABLE IF NOT EXISTS budget
                 (user_id INTEGER,
                  category TEXT,
                  limit_amount REAL,
                  PRIMARY KEY (user_id, category),
                  FOREIGN KEY(user_id) REFERENCES users(id))''')
    
    # Debts
    c.execute('''CREATE TABLE IF NOT EXISTS debts
                 (id INTEGER PRIMARY KEY AUTOINCREMENT,
                  name TEXT,
                  type TEXT,
                  amount REAL,
                  description TEXT,
                  user_id INTEGER,
                  FOREIGN KEY(user_id) REFERENCES users(id))''')

    # FIRE Goals
    c.execute('''CREATE TABLE IF NOT EXISTS fire_goals
                 (id INTEGER PRIMARY KEY AUTOINCREMENT,
                  user_id INTEGER,
                  name TEXT,
                  target_amount REAL,
                  current_saved REAL DEFAULT 0,
                  target_date TEXT,
                  FOREIGN KEY(user_id) REFERENCES users(id))''')

    # Migration: Add new columns to existing tables safely
    migrations = [
        ("users", "role", "TEXT DEFAULT 'manager'"),
        ("accounts", "client_id", "INTEGER"),
        ("transactions", "client_id", "INTEGER"),
        ("transactions", "is_leakage", "INTEGER DEFAULT 0"),
        ("transactions", "realized_pnl", "REAL DEFAULT 0"),
        ("assets", "client_id", "INTEGER"),
        ("assets", "cost_basis", "REAL"),
        ("clients", "monthly_stop_loss_pct", "REAL DEFAULT 0"),
        ("clients", "target_amount", "REAL DEFAULT 0"),
        ("clients", "investment_duration_months", "INTEGER DEFAULT 12"),
        ("fire_goals", "description", "TEXT")
    ]
    
    for table, col, def_val in migrations:
        try:
            c.execute(f"ALTER TABLE {table} ADD COLUMN {col} {def_val}")
        except sqlite3.OperationalError:
            pass

    conn.commit()
    conn.close()

@app.before_request
def auto_login():
    if 'user_id' not in session:
        conn = sqlite3.connect(DB_NAME)
        c = conn.cursor()
        user = c.execute("SELECT id, username FROM users LIMIT 1").fetchone()
        conn.close()
        if user:
            session['user_id'] = user[0]
            session['username'] = user[1]


def login_required(f):
    @functools.wraps(f)
    def decorated_function(*args, **kwargs):
        if 'user_id' not in session:
            return jsonify({'status': 'error', 'message': 'Authentication required', 'code': 401}), 401
        return f(*args, **kwargs)
    return decorated_function

def get_current_client_id():
    # Context-aware: is the manager viewing their own (ID 0/None) or a client?
    return session.get('viewing_client_id')

@app.route('/api/register', methods=['POST'])
def register():
    data = request.json
    username = data.get('username')
    password = data.get('password')
    
    if not username or not password:
        return jsonify({'status': 'error', 'message': 'Username and password required'}), 400
        
    conn = get_db_connection()
    c = conn.cursor()
    try:
        hashed_pw = generate_password_hash(password)
        c.execute("INSERT INTO users (username, password) VALUES (?, ?)", (username, hashed_pw))
        user_id = c.lastrowid
        
        # Create a default account for the new user
        c.execute("INSERT INTO accounts (name, type, balance, user_id) VALUES (?, ?, ?, ?)", 
                  ('Main Account', 'Cash', 0, user_id))
        
        conn.commit()
        session['user_id'] = user_id
        session['username'] = username
        return jsonify({'status': 'success', 'message': 'User registered successfully'})
    except sqlite3.IntegrityError:
        return jsonify({'status': 'error', 'message': 'Username already exists'}), 400
    finally:
        conn.close()

@app.route('/api/login', methods=['POST'])
def login():
    data = request.json
    username = data.get('username')
    password = data.get('password')
    
    conn = get_db_connection()
    c = conn.cursor()
    user = c.execute("SELECT * FROM users WHERE username = ?", (username,)).fetchone()
    conn.close()
    
    if user and check_password_hash(user['password'], password):
        session['user_id'] = user['id']
        session['username'] = user['username']
        return jsonify({'status': 'success', 'message': 'Logged in successfully'})
    
    return jsonify({'status': 'error', 'message': 'Invalid username or password'}), 401

@app.route('/api/logout', methods=['GET', 'POST', 'DELETE'])
def logout():
    # Session clear disabled to keep user logged in
    # session.clear()
    return jsonify({'status': 'success'})

@app.route('/api/user_status')
def user_status():
    if 'user_id' in session:
        return jsonify({
            'logged_in': True,
            'username': session.get('username'),
            'viewing_client_id': session.get('viewing_client_id')
        })
    # Fallback if before_request didn't run for some reason
    return jsonify({'logged_in': True, 'username': 'guest'})

@app.route('/api/clients', methods=['GET', 'POST'])
@login_required
def manage_clients():
    conn = get_db_connection()
    c = conn.cursor()
    m_id = session['user_id']
    
    if request.method == 'POST':
        data = request.json
        c.execute("INSERT INTO clients (manager_id, name, risk_profile, target_return_min, target_return_max, monthly_stop_loss_pct, target_amount, investment_duration_months) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
                  (m_id, data['name'], data.get('risk_profile', 'Moderate'), data.get('target_min', 0), data.get('target_max', 0), data.get('stop_loss_pct', 0), data.get('target_amount', 0), data.get('duration_months', 12)))
        conn.commit()
    
    clients = c.execute("SELECT * FROM clients WHERE manager_id = ?", (m_id,)).fetchall()
    
    result = []
    for cl in clients:
        d = dict(cl)
        # Calculate current valuation for target tracking
        assets = c.execute("SELECT sum(current_value * quantity) FROM assets WHERE client_id=?", (cl['id'],)).fetchone()[0] or 0
        cash = c.execute("SELECT sum(balance) FROM accounts WHERE client_id=?", (cl['id'],)).fetchone()[0] or 0
        d['current_valuation'] = assets + cash
        result.append(d)

    conn.close()
    return jsonify(result)

@app.route('/api/switch_client', methods=['POST'])
@login_required
def switch_client():
    client_id = request.json.get('client_id') # None or 0 means manager's own money
    session['viewing_client_id'] = client_id
    return jsonify({'status': 'success'})

@app.route('/api/discipline_report')
@login_required
def discipline_report():
    conn = get_db_connection()
    c = conn.cursor()
    u_id = session['user_id']
    cl_id = get_current_client_id()
    
    # Financial Discipline Layer: Compare Invested vs Wasted (Leakage)
    query_base = "SELECT sum(amount) as val FROM transactions WHERE user_id=? AND "
    params = [u_id]
    if cl_id:
        query_base += "client_id=? AND "
        params.append(cl_id)
    else:
        query_base += "client_id IS NULL AND "

    invested = c.execute(query_base + "type='sip'", params).fetchone()['val'] or 0
    wasted = c.execute(query_base + "is_leakage=1", params).fetchone()['val'] or 0
    
    conn.close()
    return jsonify({
        'invested': invested,
        'wasted': wasted,
        'discipline_score': max(0, 100 - (wasted/max(1, invested) * 100)) if invested > 0 else 0
    })
                   
    conn.commit()
    conn.close()

# ... existing code ...

@app.route('/api/add_asset', methods=['POST'])
@login_required
def add_asset():
    data = request.json
    conn = get_db_connection()
    c = conn.cursor()
    u_id = session['user_id']
    cl_id = get_current_client_id()
    
    # Calculate performance metrics if price provided
    value = float(data['value'])
    qty = float(data.get('quantity', 1))
    cost_basis = value # For now, initial value is cost basis
    
    c.execute("INSERT INTO assets (name, type, quantity, current_value, purchase_price, ticker, account_id, user_id, client_id, cost_basis) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
              (data['name'], data['type'], qty, value, value, data.get('ticker', ''), data.get('account_id'), u_id, cl_id, cost_basis))
    conn.commit()
    conn.close()
    return jsonify({'status': 'success'})

@app.route('/api/refresh_investments', methods=['POST'])
@login_required
def refresh_investments():
    conn = get_db_connection()
    c = conn.cursor()
    
    # Get Stocks and Mutual Funds for THIS user
    investments = c.execute("SELECT * FROM assets WHERE user_id=? AND type IN ('stock', 'mutual_fund')", (session['user_id'],)).fetchall()
    updated_count = 0
    
    for inv in investments:
        ticker = inv['ticker']
        if not ticker:
            continue
            
        try:
            # Use yfinance to fetch
            stock = yf.Ticker(ticker)
            # Fast fetch
            data = stock.history(period="1d")
            if not data.empty:
                current_price = data['Close'].iloc[-1]
                
                currency = stock.info.get('currency', 'USD')
                price_in_usd = current_price
                
                if currency != 'USD':
                    pair = f"USD{currency}=X" if currency != 'USD' else None
                    if pair:
                        try:
                            fx = yf.Ticker(pair).history(period="1d")['Close'].iloc[-1]
                            price_in_usd = current_price / fx
                        except:
                            pass
                
                new_total_value = price_in_usd * inv['quantity']
                
                c.execute("UPDATE assets SET current_value = ? WHERE id = ? AND user_id = ?", (new_total_value, inv['id'], session['user_id']))
                updated_count += 1
        except Exception as e:
            print(f"Failed to update {ticker}: {e}")
            
    conn.commit()
    conn.close()
    return jsonify({'status': 'success', 'updated': updated_count})

def get_db_connection():
    conn = sqlite3.connect(DB_NAME)
    conn.row_factory = sqlite3.Row
    return conn

@app.route('/')
def index():
    return render_template('index.html')

@app.route('/api/summary')
@login_required
def get_summary():
    conn = get_db_connection()
    c = conn.cursor()
    u_id = session['user_id']
    cl_id = get_current_client_id()
    
    # Filter by user AND (client or None)
    client_filter = "AND client_id=?" if cl_id else "AND client_id IS NULL"
    params = [u_id, cl_id] if cl_id else [u_id]
    
    assets = c.execute(f"SELECT * FROM assets WHERE user_id=? {client_filter}", params).fetchall()
    total_assets_value = sum([a['current_value'] for a in assets])
    
    cash_funds = c.execute(f"SELECT sum(balance) as val FROM accounts WHERE user_id=? {client_filter}", params).fetchone()['val'] or 0
    non_cash_assets = total_assets_value 
    
    today = datetime.date.today().isoformat()
    daily_expense = c.execute(f"SELECT sum(amount) as val FROM transactions WHERE type='expense' AND date=? AND user_id=? {client_filter}", [today] + params).fetchone()['val'] or 0
    daily_saving = c.execute(f"SELECT sum(amount) as val FROM transactions WHERE type='saving' AND date=? AND user_id=? {client_filter}", [today] + params).fetchone()['val'] or 0
    daily_sip = c.execute(f"SELECT sum(amount) as val FROM transactions WHERE type='sip' AND date=? AND user_id=? {client_filter}", [today] + params).fetchone()['val'] or 0
    daily_excluded = c.execute(f"SELECT sum(amount) as val FROM transactions WHERE type='critical_expense' AND date=? AND user_id=? {client_filter}", [today] + params).fetchone()['val'] or 0
    
    total_savings = c.execute(f"SELECT sum(amount) as val FROM transactions WHERE type='saving' AND user_id=? {client_filter}", params).fetchone()['val'] or 0

    budget_row = c.execute(f"SELECT limit_amount FROM budget WHERE category='DAILY_TOTAL' AND user_id=?", (u_id,)).fetchone()
    daily_budget = budget_row['limit_amount'] if budget_row else 0
    
    total_lent = c.execute(f"SELECT sum(amount) as val FROM debts WHERE type='lent' AND user_id=?", (u_id,)).fetchone()['val'] or 0
    total_borrowed = c.execute(f"SELECT sum(amount) as val FROM debts WHERE type='borrowed' AND user_id=?", (u_id,)).fetchone()['val'] or 0
    
    conn.close()
    
    consumed_budget = daily_expense + daily_saving + daily_sip
    raw_remaining = daily_budget - consumed_budget
    
    remaining_budget_clamped = max(0, raw_remaining)
    available_cash_display = cash_funds - remaining_budget_clamped
    
    net_worth = available_cash_display + total_savings + non_cash_assets + remaining_budget_clamped + total_lent - total_borrowed
    
    return jsonify({
        'total_wealth': net_worth,
        'net_worth': net_worth, 
        'cash_available': available_cash_display,
        'daily_expense': daily_expense,
        'daily_saving': daily_saving,
        'daily_budget': daily_budget,
        'daily_excluded': daily_excluded,
        'total_savings': total_savings,
        'total_lent': total_lent,
        'total_borrowed': total_borrowed,
        'remaining_budget': raw_remaining 
    })

@app.route('/api/accounts')
@login_required
def get_accounts():
    conn = get_db_connection()
    u_id = session['user_id']
    cl_id = get_current_client_id()
    
    client_filter = "AND client_id=?" if cl_id else "AND client_id IS NULL"
    params = [u_id, cl_id] if cl_id else [u_id]
    
    accounts = conn.execute(f'SELECT * FROM accounts WHERE user_id=? {client_filter}', params).fetchall()
    conn.close()
    return jsonify([dict(a) for a in accounts])

@app.route('/api/add_account', methods=['POST'])
@login_required
def add_account():
    data = request.json
    conn = get_db_connection()
    c = conn.cursor()
    u_id = session['user_id']
    cl_id = get_current_client_id()
    
    c.execute("INSERT INTO accounts (name, type, balance, user_id, client_id) VALUES (?, ?, ?, ?, ?)",
              (data['name'], data['type'], float(data['balance']), u_id, cl_id))
    conn.commit()
    conn.close()
    return jsonify({'status': 'success'})

@app.route('/api/delete_account/<int:id>', methods=['DELETE'])
@login_required
def delete_account(id):
    conn = get_db_connection()
    c = conn.cursor()
    u_id = session['user_id']
    
    # Check if it's the last account for THIS user
    count = c.execute("SELECT count(*) FROM accounts WHERE user_id=?", (u_id,)).fetchone()[0]
    if count <= 1:
        conn.close()
        return jsonify({'status': 'error', 'message': 'Cannot delete the only account'})
    
    # Verify ownership
    account = c.execute("SELECT id FROM accounts WHERE id=? AND user_id=?", (id, u_id)).fetchone()
    if not account:
        conn.close()
        return jsonify({'status': 'error', 'message': 'Account not found or access denied'})

    c.execute("DELETE FROM accounts WHERE id=? AND user_id=?", (id, u_id))
    c.execute("DELETE FROM transactions WHERE account_id=? AND user_id=?", (id, u_id))
    c.execute("DELETE FROM assets WHERE account_id=? AND user_id=?", (id, u_id))
    
    conn.commit()
    conn.close()
    return jsonify({'status': 'success'})

@app.route('/api/debts')
@login_required
def get_debts():
    conn = get_db_connection()
    debts = conn.execute('SELECT * FROM debts WHERE user_id=?', (session['user_id'],)).fetchall()
    conn.close()
    return jsonify([dict(d) for d in debts])

@app.route('/api/add_debt', methods=['POST'])
@login_required
def add_debt():
    data = request.json
    conn = get_db_connection()
    c = conn.cursor()
    c.execute("INSERT INTO debts (name, type, amount, description, user_id) VALUES (?, ?, ?, ?, ?)",
              (data['name'], data['type'], float(data['amount']), data.get('description', ''), session['user_id']))
    conn.commit()
    conn.close()
    return jsonify({'status': 'success'})

@app.route('/api/delete_debt/<int:id>', methods=['DELETE'])
@login_required
def delete_debt(id):
    conn = get_db_connection()
    c = conn.cursor()
    c.execute("DELETE FROM debts WHERE id=? AND user_id=?", (id, session['user_id']))
    conn.commit()
    conn.close()
    return jsonify({'status': 'success'})

@app.route('/api/set_budget', methods=['POST'])
@login_required
def set_budget():
    data = request.json
    conn = get_db_connection()
    c = conn.cursor()
    # Upsert logic for SQLite with user_id
    c.execute("INSERT OR REPLACE INTO budget (user_id, category, limit_amount) VALUES (?, ?, ?)",
              (session['user_id'], 'DAILY_TOTAL', float(data['amount'])))
    conn.commit()
    conn.close()
    return jsonify({'status': 'success'})

@app.route('/api/transfer_remaining_to_savings', methods=['POST'])
@login_required
def transfer_remaining():
    conn = get_db_connection()
    c = conn.cursor()
    u_id = session['user_id']
    today = datetime.date.today().isoformat()
    
    # Get budget
    budget_row = c.execute("SELECT limit_amount FROM budget WHERE category='DAILY_TOTAL' AND user_id=?", (u_id,)).fetchone()
    if not budget_row:
        conn.close()
        return jsonify({'status': 'error', 'message': 'No daily budget set'})
    
    daily_limit = budget_row['limit_amount']
    
    # Get consumption (Expense + Saving + SIP)
    daily_expense = c.execute("SELECT sum(amount) as val FROM transactions WHERE type='expense' AND date=? AND user_id=?", (today, u_id)).fetchone()['val'] or 0
    daily_saving = c.execute("SELECT sum(amount) as val FROM transactions WHERE type='saving' AND date=? AND user_id=?", (today, u_id)).fetchone()['val'] or 0
    daily_sip = c.execute("SELECT sum(amount) as val FROM transactions WHERE type='sip' AND date=? AND user_id=?", (today, u_id)).fetchone()['val'] or 0
    
    remaining = daily_limit - (daily_expense + daily_saving + daily_sip)
    
    if remaining > 0:
        # Create a saving transaction
        c.execute("INSERT INTO transactions (date, type, category, amount, description, user_id) VALUES (?, ?, ?, ?, ?, ?)",
              (today, 'saving', 'Budget Surplus', remaining, 'Auto-transfer from unused daily budget', u_id))
        
        # Update Liquid Cash (Subtract)
        cash_asset = c.execute("SELECT * FROM assets WHERE type='cash_fund' AND name='Liquid Cash' AND user_id=?", (u_id,)).fetchone()
        if cash_asset:
            new_value = cash_asset['current_value'] - remaining
            c.execute("UPDATE assets SET current_value = ? WHERE id = ? AND user_id = ?", (new_value, cash_asset['id'], u_id))
        else:
            c.execute("INSERT INTO assets (name, type, quantity, current_value, purchase_price, user_id) VALUES (?, ?, ?, ?, ?, ?)",
                       ('Liquid Cash', 'cash_fund', 1, -remaining, 0, u_id))
        
        conn.commit()
        msg = f"Transferred ${remaining:.2f} to savings"
    else:
        msg = "Your daily expense quota is full!"
        
    conn.close()
    return jsonify({'status': 'success', 'message': msg, 'amount': remaining})

@app.route('/api/add_transaction', methods=['POST'])
@login_required
def add_transaction():
    data = request.json
    conn = get_db_connection()
    c = conn.cursor()
    u_id = session['user_id']
    cl_id = get_current_client_id()
    
    amount = float(data['amount'])
    t_type = data['type'] 
    account_id = data.get('account_id')
    is_leakage = 1 if data.get('is_leakage') or data.get('category', '').lower() in ['betting', 'gambling', 'impulse'] else 0
    
    # Risk Control: Trade Freeze Rule
    if cl_id:
        client = c.execute("SELECT * FROM clients WHERE id=?", (cl_id,)).fetchone()
        if client and client['status'] == 'frozen':
             return jsonify({'status': 'error', 'message': 'Account is frozen due to risk limits'}), 403
             
        # Monthly Stop Loss Check (%)
        this_month = datetime.date.today().strftime('%Y-%m')
        monthly_expense = c.execute("SELECT sum(amount) FROM transactions WHERE client_id=? AND type='expense' AND date LIKE ?", (cl_id, f"{this_month}%")).fetchone()[0] or 0
        realized_losses = c.execute("SELECT sum(realized_pnl) FROM transactions WHERE client_id=? AND realized_pnl < 0 AND date LIKE ?", (cl_id, f"{this_month}%")).fetchone()[0] or 0
        total_monthly_loss = monthly_expense + abs(realized_losses)
        
        if client and client['monthly_stop_loss_pct'] > 0:
            assets = c.execute("SELECT sum(current_value * quantity) FROM assets WHERE client_id=?", (cl_id,)).fetchone()[0] or 0
            cash = c.execute("SELECT sum(balance) FROM accounts WHERE client_id=?", (cl_id,)).fetchone()[0] or 0
            total_wealth = assets + cash
            
            if total_wealth > 0:
                loss_pct = ((total_monthly_loss + amount) / total_wealth) * 100
                if loss_pct > client['monthly_stop_loss_pct']:
                     c.execute("UPDATE clients SET status='frozen' WHERE id=?", (cl_id,))
                     conn.commit()
                     return jsonify({'status': 'error', 'message': f'Monthly Stop Loss limit ({client["monthly_stop_loss_pct"]}%) breached. Account Frozen.'}), 403
    
    if not account_id:
        acc = c.execute("SELECT id FROM accounts WHERE user_id=? AND (client_id=? OR client_id IS NULL) LIMIT 1", (u_id, cl_id)).fetchone()
        account_id = acc['id'] if acc else None

    # Record Transaction
    c.execute("INSERT INTO transactions (date, type, category, amount, description, account_id, user_id, client_id, is_leakage) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
              (datetime.date.today().isoformat(), t_type, data['category'], amount, data.get('description', ''), account_id, u_id, cl_id, is_leakage))
    
    # Update Account Balance
    if account_id:
        if t_type == 'income':
            c.execute("UPDATE accounts SET balance = balance + ? WHERE id = ? AND user_id = ?", (amount, account_id, u_id))
        else:
            c.execute("UPDATE accounts SET balance = balance - ? WHERE id = ? AND user_id = ?", (amount, account_id, u_id))

    conn.commit()
    conn.close()
    return jsonify({'status': 'success'})



@app.route('/api/crypto_prices')
def get_crypto_prices():
    try:
        # Fetch top coins
        prices = cg.get_price(ids=['bitcoin', 'ethereum', 'solana', 'dogecoin'], vs_currencies='usd', include_24hr_change='true')
        return jsonify(prices)
    except Exception as e:
        return jsonify({'error': str(e)})

@app.route('/api/crypto_prices_extended')
def get_crypto_prices_extended():
    try:
        # Get coin IDs from query parameter
        coins = request.args.get('coins', 'bitcoin,ethereum')
        coin_list = coins.split(',')
        
        # Fetch prices with 24h change
        prices = cg.get_price(
            ids=coin_list,
            vs_currencies='usd',
            include_24hr_change='true'
        )
        return jsonify(prices)
    except Exception as e:
        return jsonify({'error': str(e)})

@app.route('/api/update_asset_value', methods=['POST'])
@login_required
def update_asset_value():
    data = request.json
    asset_id = data.get('id')
    new_value = float(data.get('value'))
    
    conn = get_db_connection()
    c = conn.cursor()
    c.execute("UPDATE assets SET current_value = ? WHERE id = ? AND user_id = ?", (new_value, asset_id, session['user_id']))
    conn.commit()
    conn.close()
    
    return jsonify({'status': 'success'})


@app.route('/api/transactions')
@login_required
def get_transactions():
    limit = request.args.get('limit', 50)
    conn = get_db_connection()
    u_id = session['user_id']
    cl_id = get_current_client_id()
    
    client_filter = "AND client_id=?" if cl_id else "AND client_id IS NULL"
    params = [u_id, cl_id] if cl_id else [u_id]
    
    if limit == 'all':
        txs = conn.execute(f'SELECT * FROM transactions WHERE user_id=? {client_filter} ORDER BY id DESC', params).fetchall()
    else:
        txs = conn.execute(f'SELECT * FROM transactions WHERE user_id=? {client_filter} ORDER BY id DESC LIMIT ?', params + [limit]).fetchall()
    conn.close()
    return jsonify([dict(tx) for tx in txs])

@app.route('/api/delete_transaction/<int:id>', methods=['DELETE'])
@login_required
def delete_transaction(id):
    conn = get_db_connection()
    c = conn.cursor()
    c.execute("DELETE FROM transactions WHERE id=? AND user_id=?", (id, session['user_id']))
    conn.commit()
    conn.close()
    return jsonify({'status': 'success'})

@app.route('/api/delete_transactions', methods=['POST'])
@login_required
def delete_transactions():
    data = request.json
    ids = data.get('ids', [])
    u_id = session['user_id']
    
    if not ids:
        return jsonify({'status': 'error', 'message': 'No transaction IDs provided'})
    
    conn = get_db_connection()
    c = conn.cursor()
    
    # Delete multiple transactions (safely for current user)
    placeholders = ','.join('?' * len(ids))
    c.execute(f"DELETE FROM transactions WHERE user_id=? AND id IN ({placeholders})", [u_id] + ids)
    
    conn.commit()
    conn.close()
    
    return jsonify({'status': 'success', 'deleted': len(ids)})


@app.route('/api/assets')
@login_required
def get_assets():
    conn = get_db_connection()
    u_id = session['user_id']
    cl_id = get_current_client_id()
    
    client_filter = "AND client_id=?" if cl_id else "AND client_id IS NULL"
    params = [u_id, cl_id] if cl_id else [u_id]
    
    assets = conn.execute(f'SELECT * FROM assets WHERE user_id=? {client_filter}', params).fetchall()
    conn.close()
    return jsonify([dict(a) for a in assets])

@app.route('/api/delete_asset/<int:id>', methods=['DELETE'])
@login_required
def delete_asset(id):
    conn = get_db_connection()
    conn.execute('DELETE FROM assets WHERE id = ? AND user_id = ?', (id, session['user_id']))
    conn.commit()
    conn.close()
    return jsonify({'status': 'success'})

@app.route('/api/sell_asset/<int:id>', methods=['POST'])
@login_required
def sell_asset(id):
    data = request.json or {}
    conn = get_db_connection()
    c = conn.cursor()
    u_id = session['user_id']
    cl_id = get_current_client_id()
    
    # Get asset details first
    asset = c.execute('SELECT * FROM assets WHERE id = ? AND user_id = ?', (id, u_id)).fetchone()
    if not asset:
        conn.close()
        return jsonify({'status': 'error', 'message': 'Asset not found'})
    
    # Get sell parameters (quantity and price)
    sell_quantity = float(data.get('quantity', asset['quantity']))
    custom_price = float(data.get('price', 0)) if data.get('price') else None
    
    # Validate quantity
    if sell_quantity <= 0 or sell_quantity > asset['quantity']:
        conn.close()
        return jsonify({'status': 'error', 'message': 'Invalid quantity'})
    
    # Calculate sale amount
    if custom_price:
        amount = sell_quantity * custom_price
    else:
        price_per_unit = asset['current_value'] / asset['quantity'] if asset['quantity'] > 0 else asset['current_value']
        amount = sell_quantity * price_per_unit

    # Realized P&L Calculation: (Sale Price - Cost Basis) * Quantity
    # Note: assets.purchase_price might be used as total cost basis or unit cost depending on implementation.
    # In my 'invest' function, I update 'cost_basis' as a total.
    unit_cost = (asset['cost_basis'] or 0) / asset['quantity'] if asset['quantity'] > 0 else 0
    realized_pnl = amount - (unit_cost * sell_quantity)
    
    # Create Income Transaction
    today = datetime.date.today().isoformat()
    description = f"Sold {sell_quantity} units of {asset['name']}"
    if custom_price:
        description += f" @ custom price"
    
    c.execute("INSERT INTO transactions (date, type, category, amount, description, account_id, user_id, client_id, realized_pnl) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
              (today, 'income', 'Asset Sale', amount, description, asset['account_id'], u_id, cl_id, realized_pnl))
    
    # Update Account Balance
    if asset['account_id']:
        c.execute("UPDATE accounts SET balance = balance + ? WHERE id = ? AND user_id = ?", (amount, asset['account_id'], u_id))
    else:
        acc = c.execute("SELECT id FROM accounts WHERE user_id=? AND (client_id=? OR client_id IS NULL) LIMIT 1", (u_id, cl_id)).fetchone()
        if acc:
            c.execute("UPDATE accounts SET balance = balance + ? WHERE id = ? AND user_id = ?", (amount, acc['id'], u_id))
    
    # Update or Delete Asset
    if sell_quantity >= asset['quantity']:
        c.execute('DELETE FROM assets WHERE id = ? AND user_id = ?', (id, u_id))
    else:
        remaining_quantity = asset['quantity'] - sell_quantity
        remaining_value = asset['current_value'] * (remaining_quantity / asset['quantity'])
        remaining_cost = (asset['purchase_price'] or 0) * (remaining_quantity / asset['quantity'])
        remaining_basis = (asset['cost_basis'] or 0) * (remaining_quantity / asset['quantity'])
        
        c.execute('UPDATE assets SET quantity = ?, current_value = ?, purchase_price = ?, cost_basis = ? WHERE id = ? AND user_id = ?',
                  (remaining_quantity, remaining_value, remaining_cost, remaining_basis, id, u_id))
    
    conn.commit()
    conn.close()
    return jsonify({
        'status': 'success', 
        'amount': amount, 
        'name': asset['name'],
        'quantity': sell_quantity,
        'realized_pnl': realized_pnl
    })

@app.route('/api/invest', methods=['POST'])
@login_required
def invest():
    data = request.json
    conn = get_db_connection()
    c = conn.cursor()
    u_id = session['user_id']
    cl_id = get_current_client_id()
    
    # Risk Control
    if cl_id:
        client = c.execute("SELECT * FROM clients WHERE id=?", (cl_id,)).fetchone()
        if client and client['status'] == 'frozen':
             return jsonify({'status': 'error', 'message': 'Account is frozen'}), 403

    name = data['name']
    t_type = data['type'] # stock, mutual_fund, sip
    amount = float(data['amount']) # Amount invested
    quantity = float(data.get('quantity', 0))
    ticker = data.get('ticker', '')
    account_id = data.get('account_id')
    
    if not account_id:
        acc = c.execute("SELECT id FROM accounts WHERE user_id=? AND (client_id=? OR client_id IS NULL) LIMIT 1", (u_id, cl_id)).fetchone()
        account_id = acc['id'] if acc else None

    # 1. Update/Create Asset first to get the ID
    client_filter = "AND client_id=?" if cl_id else "AND client_id IS NULL"
    params = [name, t_type, u_id, cl_id] if cl_id else [name, t_type, u_id]
    
    existing = c.execute(f"SELECT * FROM assets WHERE name=? AND type=? AND user_id=? {client_filter}", params).fetchone()
    
    if existing:
        asset_id = existing['id']
        new_qty = existing['quantity'] + quantity
        new_val = existing['current_value'] + amount
        new_cost = (existing['purchase_price'] or 0) + amount
        new_basis = (existing['cost_basis'] or 0) + amount
        c.execute("UPDATE assets SET quantity=?, current_value=?, purchase_price=?, cost_basis=? WHERE id=? AND user_id=?", 
                  (new_qty, new_val, new_cost, new_basis, asset_id, u_id))
    else:
        c.execute("INSERT INTO assets (name, type, quantity, current_value, purchase_price, ticker, account_id, user_id, client_id, cost_basis) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
                  (name, t_type, quantity, amount, amount, ticker, account_id, u_id, cl_id, amount))
        asset_id = c.lastrowid

    # 2. Record Transaction with Asset ID
    today = data.get('date', datetime.date.today().isoformat())
    tx_type = 'sip' if t_type in ['sip', 'mutual_fund'] else 'expense'
    
    c.execute("INSERT INTO transactions (date, type, category, amount, description, account_id, asset_id, user_id, client_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
              (today, tx_type, 'Investment', amount, f"Invested in {name}", account_id, asset_id, u_id, cl_id))
              
    # 3. Deduct from Account
    if account_id:
        c.execute("UPDATE accounts SET balance = balance - ? WHERE id = ? AND user_id = ?", (amount, account_id, u_id))
                   
    conn.commit()
    conn.close()
    return jsonify({'status': 'success'})


# ================= FIRE GOALS API =================

@app.route('/api/fire_goals', methods=['GET', 'POST'])
@login_required
def manage_fire_goals():
    conn = get_db_connection()
    c = conn.cursor()
    u_id = session['user_id']
    
    if request.method == 'GET':
        goals = c.execute("SELECT * FROM fire_goals WHERE user_id = ?", (u_id,)).fetchall()
        
        # Calculate progress for each goal
        # For simple tracking, user manually updates 'current_saved' or we could link it to specific accounts/assets
        # To keep it flexible as requested ("multiple fire targets for different things"), manual + auto net worth is good.
        # Let's return the raw goal data.
        
        goals_list = [dict(g) for g in goals]
        conn.close()
        return jsonify(goals_list)

    elif request.method == 'POST':
        data = request.json
        name = data.get('name')
        target_amount = float(data.get('target_amount'))
        current_saved = float(data.get('current_saved', 0))
        target_date = data.get('target_date') # Optional YYYY-MM-DD
        description = data.get('description', '') # Optional description
        
        c.execute("INSERT INTO fire_goals (user_id, name, target_amount, current_saved, target_date, description) VALUES (?, ?, ?, ?, ?, ?)",
                  (u_id, name, target_amount, current_saved, target_date, description))
        conn.commit()
        conn.close()
        return jsonify({'status': 'success', 'message': 'FIRE Goal Added'})

@app.route('/api/delete_fire_goal/<int:id>', methods=['DELETE'])
@login_required
def delete_fire_goal(id):
    conn = get_db_connection()
    c = conn.cursor()
    u_id = session['user_id']
    c.execute("DELETE FROM fire_goals WHERE id = ? AND user_id = ?", (id, u_id))
    conn.commit()
    conn.close()
    return jsonify({'status': 'success'})
@app.route('/api/asset_details/<int:asset_id>')
@login_required
def get_asset_details(asset_id):
    conn = get_db_connection()
    c = conn.cursor()
    u_id = session['user_id']
    
    asset = c.execute('SELECT * FROM assets WHERE id = ? AND user_id = ?', (asset_id, u_id)).fetchone()
    if not asset:
        conn.close()
        return jsonify({'error': 'Asset not found'}), 404
        
    transactions = c.execute('SELECT * FROM transactions WHERE asset_id = ? AND user_id = ? ORDER BY date ASC', (asset_id, u_id)).fetchall()
    
    conn.close()
    return jsonify({
        'asset': dict(asset),
        'history': [dict(tx) for tx in transactions]
    })

# Ensure database is initialized before the app starts handling requests
with app.app_context():
    init_db()

if __name__ == '__main__':
    port = int(os.environ.get("PORT", 5000))
    # debug is set based on FLASK_DEBUG env var or defaults to False
    is_debug = os.environ.get('FLASK_DEBUG', 'False').lower() == 'true'
    app.run(debug=is_debug, host='0.0.0.0', port=port)
