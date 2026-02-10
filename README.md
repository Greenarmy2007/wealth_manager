# WealthFlow | Premium Wealth Manager 💰

A professional, mobile-first Wealth and Financial Discipline Manager built with Flask. Features a PWA (Progressive Web App) interface for a native-like mobile experience.

## ✨ Features
- **Net Worth Tracking**: Real-time asset valuation using yfinance.
- **Freedom Targets**: Set and track personalized financial goals with detailed descriptions.
- **PWA Ready**: Install as a native app on Android/iOS via Chrome/Safari.
- **Financial Discipline**: Track spending vs budgets and monitor "Wealth Leakage".
- **Multi-Client Support**: Manage personal and client portfolios with strict segregation.

## 📱 Mobile Installation (Option 1)
This app is a PWA. To install on your phone:
1. Run the app on your computer: `python app.py`
2. Access your computer's IP (e.g., `http://192.168.1.5:5000`) on your mobile Chrome/Safari.
3. Tap **Menu** -> **Install App** (Chrome) or **Add to Home Screen** (Safari).

## 🚀 Getting Started
1. Clone the repository:
   ```bash
   git clone [your-repo-url]
   cd wealth_manager
   ```
2. Install dependencies:
   ```bash
   pip install -r requirements.txt
   ```
3. Run the application:
   ```bash
   python app.py
   ```
4. Access via browser: `http://localhost:5000`

## 🛠️ Tech Stack
- **Backend**: Python / Flask
- **Database**: SQLite
- **Frontend**: Vanilla JS / HTML5 / CSS3
- **Data**: yfinance (Market Data), CoinGecko (Crypto)
- **Charts**: Chart.js

## 📜 License
MIT License - Copyright (c) 2026 Advait Bhadade

## 🚀 Deployment

This application is ready to be deployed on platforms like **Heroku**, **Render**, or **Vercel**.

### Deployment Checklist:
1. **Environment Variables**: Set `SECRET_KEY` on your hosting provider for session security. Set `FLASK_DEBUG=False` for production.
2. **Persistent Storage**: This app uses SQLite by default. Note that some platforms (like Heroku) have ephemeral filesystems. For permanent data, consider using a cloud database or a persistent disk volume.
3. **PWA**: Ensure your deployment uses HTTPS to enable PWA features.

### Deploy to Render/Heroku:
- The included `Procfile` specifies the web command: `gunicorn app:app`.
- Ensure `requirements.txt` is installed automatically.

### Deploy to Vercel:
- The included `vercel.json` is configured for `@vercel/python`.
