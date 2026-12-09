import React, { useEffect, useState } from 'react';
import {
  LayoutDashboard,
  Users,
  Car,
  Route,
  Package,
  Wallet,
  Banknote,
  MessageSquareWarning,
  Settings,
  LogOut,
  CheckCircle2,
  XCircle,
  ShieldCheck,
  RefreshCw,
  Eye,
  UserPlus,
  KeyRound,
  MapPin,
  AlertTriangle,
  Megaphone,
  Download,
  CreditCard,
  Copy,
} from 'lucide-react';
import { apiRequest } from './api';

type Tab =
  | 'analytics'
  | 'fleet'
  | 'drivers'
  | 'users'
  | 'rides'
  | 'couriers'
  | 'transactions'
  | 'withdrawals'
  | 'gateways'
  | 'sos'
  | 'tickets'
  | 'marketing'
  | 'settings';

function formatMoney(n: number | undefined, symbol = 'D') {
  return `${symbol}${Number(n || 0).toLocaleString(undefined, { maximumFractionDigits: 2 })}`;
}

export default function App() {
  const [token, setToken] = useState<string | null>(() => localStorage.getItem('tunksgo_admin_token'));
  const [adminUser, setAdminUser] = useState<any>(null);
  const [tab, setTab] = useState<Tab>('analytics');
  const [identifier, setIdentifier] = useState('admin@tunksgo.com');
  const [password, setPassword] = useState('');
  const [authError, setAuthError] = useState('');
  const [loading, setLoading] = useState(false);

  // Data states
  const [analytics, setAnalytics] = useState<any>(null);
  const [users, setUsers] = useState<any[]>([]);
  const [drivers, setDrivers] = useState<any[]>([]);
  const [kycFilter, setKycFilter] = useState<string>('all');
  const [rides, setRides] = useState<any[]>([]);
  const [rideFilter, setRideFilter] = useState<string>('all');
  const [couriers, setCouriers] = useState<any[]>([]);
  const [courierFilter, setCourierFilter] = useState<string>('all');
  const [transactions, setTransactions] = useState<any[]>([]);
  const [withdrawals, setWithdrawals] = useState<any[]>([]);
  const [tickets, setTickets] = useState<any[]>([]);
  const [sosAlerts, setSosAlerts] = useState<any[]>([]);
  const [fleet, setFleet] = useState<any>(null);
  const [promos, setPromos] = useState<any[]>([]);
  const [announcements, setAnnouncements] = useState<any[]>([]);
  const [gateways, setGateways] = useState<any[]>([]);
  const [webhookLogs, setWebhookLogs] = useState<any[]>([]);
  const [gwDrafts, setGwDrafts] = useState<Record<string, any>>({});
  const [settings, setSettings] = useState<Record<string, string>>({});
  const [admins, setAdmins] = useState<any[]>([]);
  const [toast, setToast] = useState<string>('');

  // Promo & Announcement forms
  const [promoCode, setPromoCode] = useState('');
  const [promoPct, setPromoPct] = useState('15');
  const [promoMax, setPromoMax] = useState('150');
  const [annTitle, setAnnTitle] = useState('');
  const [annBody, setAnnBody] = useState('');
  const [annTarget, setAnnTarget] = useState<'all' | 'passengers' | 'drivers'>('all');

  // Modals (no window.prompt!)
  const [rejectModal, setRejectModal] = useState<{ driverId: string; name: string } | null>(null);
  const [rejectReason, setRejectReason] = useState('Please upload clearer, unexpired KYC documents.');
  const [docPreviewUrl, setDocPreviewUrl] = useState<{ url: string; title: string } | null>(null);
  const [ticketModal, setTicketModal] = useState<any | null>(null);
  const [ticketReply, setTicketReply] = useState('');

  // Admin account management forms
  const [newAdminName, setNewAdminName] = useState('');
  const [newAdminEmail, setNewAdminEmail] = useState('');
  const [newAdminPhone, setNewAdminPhone] = useState('+220');
  const [newAdminPassword, setNewAdminPassword] = useState('');
  const [curPw, setCurPw] = useState('');
  const [nextPw, setNextPw] = useState('');

  const showToast = (msg: string) => {
    setToast(msg);
    setTimeout(() => setToast(''), 3500);
  };

  const loadData = async (currentToken: string, currentTab: Tab) => {
    setLoading(true);
    try {
      const [me, an, setRes] = await Promise.all([
        apiRequest('/api/auth/me', { token: currentToken }),
        apiRequest('/api/admin/analytics', { token: currentToken }),
        apiRequest('/api/admin/settings', { token: currentToken }),
      ]);
      if (!['admin', 'super_admin'].includes(me.user.role)) {
        throw new Error('Admin role required');
      }
      setAdminUser(me.user);
      setAnalytics(an);
      setSettings(setRes.settings || {});

      if (currentTab === 'users') {
        const res = await apiRequest('/api/admin/users', { token: currentToken });
        setUsers(res.users);
      } else if (currentTab === 'drivers') {
        const res = await apiRequest('/api/admin/drivers', { token: currentToken });
        setDrivers(res.drivers);
      } else if (currentTab === 'rides') {
        const q = rideFilter === 'all' ? '' : `?status=${rideFilter}`;
        const res = await apiRequest(`/api/admin/rides${q}`, { token: currentToken });
        setRides(res.rides);
      } else if (currentTab === 'couriers') {
        const q = courierFilter === 'all' ? '' : `?status=${courierFilter}`;
        const res = await apiRequest(`/api/admin/couriers${q}`, { token: currentToken });
        setCouriers(res.deliveries);
      } else if (currentTab === 'transactions') {
        const res = await apiRequest('/api/admin/transactions', { token: currentToken });
        setTransactions(res.transactions);
      } else if (currentTab === 'withdrawals') {
        const res = await apiRequest('/api/admin/withdrawals', { token: currentToken });
        setWithdrawals(res.withdrawals);
      } else if (currentTab === 'fleet') {
        setFleet(await apiRequest('/api/admin/fleet', { token: currentToken }));
      } else if (currentTab === 'sos') {
        const res = await apiRequest('/api/admin/sos', { token: currentToken });
        setSosAlerts(res.alerts || []);
      } else if (currentTab === 'marketing') {
        const [pRes, aRes] = await Promise.all([
          apiRequest('/api/admin/promos', { token: currentToken }),
          apiRequest('/api/admin/announcements', { token: currentToken }),
        ]);
        setPromos(pRes.promos || []);
        setAnnouncements(aRes.announcements || []);
      } else if (currentTab === 'gateways') {
        const [gwRes, logRes] = await Promise.all([
          apiRequest('/api/admin/payment-gateways', { token: currentToken }),
          apiRequest('/api/admin/payment-gateways/webhooks/logs', { token: currentToken }),
        ]);
        setGateways(gwRes.gateways || []);
        setWebhookLogs(logRes.logs || []);
        const drafts: Record<string, any> = {};
        for (const g of gwRes.gateways || []) {
          drafts[g.provider] = {
            is_enabled: g.is_enabled,
            mode: g.mode,
            api_base_url: g.api_base_url,
            public_key: g.public_key,
            secret_key: '',
            webhook_secret: '',
          };
        }
        setGwDrafts(drafts);
      } else if (currentTab === 'tickets') {
        const res = await apiRequest('/api/admin/tickets', { token: currentToken });
        setTickets(res.tickets);
      } else if (currentTab === 'settings') {
        const admRes = await apiRequest('/api/admin/admins', { token: currentToken });
        setAdmins(admRes.admins || []);
      }
    } catch (err: any) {
      if (err.message.includes('Admin') || err.message.includes('token')) {
        localStorage.removeItem('tunksgo_admin_token');
        setToken(null);
      }
      showToast(err.message);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (token) loadData(token, tab);
  }, [token, tab, rideFilter, courierFilter]);

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthError('');
    try {
      const res = await apiRequest('/api/auth/login', {
        method: 'POST',
        body: { identifier, password },
      });
      if (!['admin', 'super_admin'].includes(res.user.role)) {
        setAuthError('Access denied: administrator role required.');
        return;
      }
      localStorage.setItem('tunksgo_admin_token', res.token);
      setToken(res.token);
      setAdminUser(res.user);
    } catch (err: any) {
      setAuthError(err.message);
    }
  };

  const handleLogout = () => {
    localStorage.removeItem('tunksgo_admin_token');
    setToken(null);
    setAdminUser(null);
  };

  if (!token) {
    return (
      <div style={{ minHeight: '100vh', display: 'grid', placeItems: 'center', padding: 24, background: '#F7F4FC' }}>
        <form onSubmit={handleLogin} className="card" style={{ width: '100%', maxWidth: 440, padding: 32 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginBottom: 20 }}>
            <div
              style={{
                width: 46,
                height: 46,
                borderRadius: 12,
                background: '#6926D9',
                color: '#fff',
                display: 'grid',
                placeItems: 'center',
              }}
            >
              <ShieldCheck size={24} />
            </div>
            <div>
              <h1 style={{ fontSize: 22, fontWeight: 800 }}>TunksGo Admin</h1>
              <p style={{ fontSize: 13, color: '#6B647A' }}>🇬🇲 The Gambia • Operations & KYC Console</p>
            </div>
          </div>

          {authError && (
            <div style={{ background: '#FEE2E2', color: '#991B1B', padding: 12, borderRadius: 10, marginBottom: 16, fontSize: 13 }}>
              {authError}
            </div>
          )}

          <div style={{ marginBottom: 14 }}>
            <label style={{ display: 'block', fontSize: 13, fontWeight: 600, marginBottom: 6 }}>Admin Email</label>
            <input value={identifier} onChange={(e) => setIdentifier(e.target.value)} required />
          </div>
          <div style={{ marginBottom: 18 }}>
            <label style={{ display: 'block', fontSize: 13, fontWeight: 600, marginBottom: 6 }}>Password</label>
            <input
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="Enter admin password"
              required
            />
          </div>
          <button className="btn btn-primary" style={{ width: '100%' }} type="submit">
            Sign In to Operations Console
          </button>

          <div
            style={{
              marginTop: 18,
              padding: 12,
              borderRadius: 12,
              background: '#F7F4FC',
              border: '1px solid #EAE4F5',
              fontSize: 12,
              color: '#6B647A',
            }}
          >
            <div style={{ fontWeight: 700, color: '#171321', marginBottom: 4 }}>Default Super Admin Login</div>
            <div>Email: <code>admin@tunksgo.com</code></div>
            <div>Password: <code>Admin@123456</code></div>
            <button
              type="button"
              className="btn btn-secondary"
              style={{ marginTop: 8, width: '100%', padding: '7px 12px', fontSize: 12 }}
              onClick={() => {
                setIdentifier('admin@tunksgo.com');
                setPassword('Admin@123456');
              }}
            >
              Fill Default Admin Credentials
            </button>
          </div>
        </form>
      </div>
    );
  }

  const navItems: { id: Tab; label: string; icon: React.ReactNode; badge?: number }[] = [
    { id: 'analytics', label: 'Analytics', icon: <LayoutDashboard size={18} /> },
    { id: 'fleet', label: 'Live Fleet Map', icon: <MapPin size={18} /> },
    { id: 'drivers', label: 'Driver KYC', icon: <Car size={18} />, badge: analytics?.pending_verifications || 0 },
    { id: 'users', label: 'Passengers', icon: <Users size={18} /> },
    { id: 'rides', label: 'Rides & Trips', icon: <Route size={18} /> },
    { id: 'couriers', label: 'Courier Deliveries', icon: <Package size={18} /> },
    { id: 'transactions', label: 'Transactions', icon: <Wallet size={18} /> },
    { id: 'withdrawals', label: 'Driver Payouts', icon: <Banknote size={18} />, badge: analytics?.pending_withdrawals || 0 },
    { id: 'gateways', label: 'Payment Gateways', icon: <CreditCard size={18} /> },
    { id: 'sos', label: 'SOS Safety', icon: <AlertTriangle size={18} />, badge: analytics?.active_sos || 0 },
    { id: 'tickets', label: 'Disputes & Support', icon: <MessageSquareWarning size={18} />, badge: analytics?.open_tickets || 0 },
    { id: 'marketing', label: 'Promos & Broadcasts', icon: <Megaphone size={18} /> },
    { id: 'settings', label: 'Fees & Settings', icon: <Settings size={18} /> },
  ];

  const downloadCsv = async (type: 'rides' | 'couriers' | 'transactions' | 'withdrawals') => {
    try {
      const res = await fetch(`/api/admin/export/${type}`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (!res.ok) throw new Error('CSV export failed');
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `tunksgo-${type}.csv`;
      a.click();
      URL.revokeObjectURL(url);
      showToast(`Exported tunksgo-${type}.csv`);
    } catch (err: any) {
      showToast(err.message);
    }
  };

  const symbol = settings.currency_symbol || 'D';
  const filteredDrivers = drivers.filter((d) => kycFilter === 'all' || d.verification_status === kycFilter);

  return (
    <div style={{ display: 'flex', minHeight: '100vh' }}>
      {/* Sidebar */}
      <aside
        style={{
          width: 264,
          background: '#171321',
          color: '#fff',
          padding: 20,
          display: 'flex',
          flexDirection: 'column',
          justifyContent: 'space-between',
        }}
      >
        <div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 24 }}>
            <div style={{ width: 38, height: 38, borderRadius: 10, background: '#6926D9', display: 'grid', placeItems: 'center', fontWeight: 800 }}>
              TG
            </div>
            <div>
              <div style={{ fontWeight: 800, fontSize: 17 }}>TunksGo</div>
              <div style={{ fontSize: 11, color: '#A79EC0' }}>🇬🇲 The Gambia • Admin</div>
            </div>
          </div>

          <nav style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
            {navItems.map((item) => {
              const active = tab === item.id;
              return (
                <button
                  key={item.id}
                  onClick={() => setTab(item.id)}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    padding: '10px 14px',
                    borderRadius: 12,
                    border: 'none',
                    cursor: 'pointer',
                    textAlign: 'left',
                    fontSize: 14,
                    fontWeight: active ? 600 : 500,
                    background: active ? '#6926D9' : 'transparent',
                    color: active ? '#fff' : '#C9C2DC',
                  }}
                >
                  <span style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                    {item.icon}
                    {item.label}
                  </span>
                  {item.badge ? (
                    <span
                      style={{
                        background: active ? 'rgba(255,255,255,0.25)' : '#D97706',
                        color: '#fff',
                        borderRadius: 999,
                        padding: '2px 8px',
                        fontSize: 11,
                        fontWeight: 700,
                      }}
                    >
                      {item.badge}
                    </span>
                  ) : null}
                </button>
              );
            })}
          </nav>
        </div>

        <div style={{ borderTop: '1px solid rgba(255,255,255,0.1)', paddingTop: 16 }}>
          <div style={{ fontSize: 13, fontWeight: 600 }}>{adminUser?.full_name}</div>
          <div style={{ fontSize: 12, color: '#A79EC0', marginBottom: 12 }}>
            {adminUser?.email} ({adminUser?.role})
          </div>
          <button
            onClick={handleLogout}
            className="btn"
            style={{ width: '100%', background: 'rgba(255,255,255,0.08)', color: '#fff' }}
          >
            <LogOut size={16} /> Sign Out
          </button>
        </div>
      </aside>

      {/* Main Content */}
      <main style={{ flex: 1, padding: 28, overflowY: 'auto' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 22 }}>
          <h1 style={{ fontSize: 24, fontWeight: 800 }}>
            {navItems.find((n) => n.id === tab)?.label}
          </h1>
          <button className="btn btn-secondary" onClick={() => loadData(token, tab)} disabled={loading}>
            <RefreshCw size={16} /> {loading ? 'Refreshing...' : 'Refresh'}
          </button>
        </div>

        {toast && (
          <div style={{ background: '#171321', color: '#fff', padding: '12px 18px', borderRadius: 12, marginBottom: 18, fontSize: 14 }}>
            {toast}
          </div>
        )}

        {tab === 'analytics' && analytics && (
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 16 }}>
            <KpiCard label="Total Passengers" value={analytics.total_users} onClick={() => setTab('users')} />
            <KpiCard label="Registered Drivers" value={`${analytics.total_drivers} (${analytics.online_drivers} online)`} onClick={() => setTab('drivers')} />
            <KpiCard label="Pending Driver KYC" value={analytics.pending_verifications} accent="#D97706" onClick={() => setTab('drivers')} />
            <KpiCard label="Active / Completed Rides" value={`${analytics.active_rides} / ${analytics.completed_rides}`} accent="#6926D9" onClick={() => setTab('rides')} />
            <KpiCard label="Active / Delivered Couriers" value={`${analytics.active_couriers || 0} / ${analytics.delivered_couriers || 0}`} accent="#4515A5" onClick={() => setTab('couriers')} />
            <KpiCard label="Cancelled Rides" value={analytics.cancelled_rides} accent="#DC2626" />
            <KpiCard label="Gross Revenue (GMD)" value={formatMoney(analytics.gross_revenue, symbol)} accent="#16A36A" />
            <KpiCard label="Platform Commission" value={formatMoney(analytics.total_commission, symbol)} accent="#6926D9" />
            <KpiCard label="Driver Payouts Earned" value={formatMoney(analytics.total_driver_payouts, symbol)} />
            <KpiCard label="Pending Withdrawals" value={`${analytics.pending_withdrawals} (${formatMoney(analytics.pending_withdrawal_amount, symbol)})`} onClick={() => setTab('withdrawals')} />
            <KpiCard label="Active SOS Alerts" value={analytics.active_sos || 0} accent="#DC2626" onClick={() => setTab('sos')} />
            <KpiCard label="Open Support Tickets" value={analytics.open_tickets} onClick={() => setTab('tickets')} />
          </div>
        )}

        {tab === 'fleet' && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
            <div className="card" style={{ padding: 0, overflow: 'hidden', height: 420 }}>
              <iframe
                title="TunksGo Live Fleet Map — The Gambia"
                style={{ width: '100%', height: '100%', border: 'none' }}
                srcDoc={`
                  <!DOCTYPE html><html><head>
                  <link rel="stylesheet" href="https://unpkg.com/leaflet@1.9.4/dist/leaflet.css" />
                  <script src="https://unpkg.com/leaflet@1.9.4/dist/leaflet.js"></script>
                  <style>html,body,#m{margin:0;height:100%;width:100%;font-family:sans-serif;}</style>
                  </head><body><div id="m"></div><script>
                  const map = L.map('m').setView([13.4549, -16.579], 12);
                  L.tileLayer('https://{s}.basemaps.cartocdn.com/light_all/{z}/{x}/{y}{r}.png').addTo(map);
                  const fleet = ${JSON.stringify(fleet || { online_drivers: [], active_rides: [], active_couriers: [], active_sos: [] })};
                  (fleet.online_drivers || []).forEach(d => {
                    if (d.current_lat && d.current_lng) {
                      L.circleMarker([d.current_lat, d.current_lng], { radius: 8, color: '#6926D9', fillColor: '#6926D9', fillOpacity: 0.9 })
                        .bindPopup('<b>Driver:</b> ' + d.full_name + '<br/>' + (d.plate_number || '')).addTo(map);
                    }
                  });
                  (fleet.active_rides || []).forEach(r => {
                    L.circleMarker([r.pickup_lat, r.pickup_lng], { radius: 7, color: '#16A36A', fillColor: '#16A36A', fillOpacity: 0.85 })
                      .bindPopup('<b>Ride (' + r.status + ')</b><br/>' + r.pickup_address).addTo(map);
                  });
                  (fleet.active_sos || []).forEach(s => {
                    if (s.lat && s.lng) {
                      L.circleMarker([s.lat, s.lng], { radius: 10, color: '#DC2626', fillColor: '#DC2626', fillOpacity: 0.95 })
                        .bindPopup('<b>SOS ALERT:</b> ' + s.full_name + ' (' + s.phone + ')').addTo(map);
                    }
                  });
                  </script></body></html>
                `}
              />
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 14 }}>
              <KpiCard label="Online Drivers" value={fleet?.online_drivers?.length || 0} accent="#6926D9" />
              <KpiCard label="Active Rides" value={fleet?.active_rides?.length || 0} accent="#16A36A" />
              <KpiCard label="Active Couriers" value={fleet?.active_couriers?.length || 0} accent="#4515A5" />
              <KpiCard label="Active SOS Alerts" value={fleet?.active_sos?.length || 0} accent="#DC2626" />
            </div>
          </div>
        )}

        {tab === 'drivers' && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              {['all', 'pending', 'approved', 'rejected', 'not_submitted'].map((f) => (
                <button
                  key={f}
                  className={`btn ${kycFilter === f ? 'btn-primary' : 'btn-secondary'}`}
                  onClick={() => setKycFilter(f)}
                >
                  {f.replace('_', ' ').toUpperCase()}
                </button>
              ))}
            </div>

            {filteredDrivers.length === 0 ? (
              <div className="card">No drivers found for this KYC filter.</div>
            ) : (
              filteredDrivers.map((d) => (
                <div key={d.id} className="card">
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: 12 }}>
                    <div>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                        <h3 style={{ fontSize: 18, fontWeight: 700 }}>{d.full_name}</h3>
                        <span
                          className={`badge ${
                            d.verification_status === 'approved'
                              ? 'badge-green'
                              : d.verification_status === 'pending'
                              ? 'badge-amber'
                              : d.verification_status === 'rejected'
                              ? 'badge-red'
                              : 'badge-gray'
                          }`}
                        >
                          KYC: {d.verification_status.toUpperCase()}
                        </span>
                        {d.is_online ? <span className="badge badge-purple">Online</span> : null}
                      </div>
                      <p style={{ fontSize: 13, color: '#6B647A', marginTop: 4 }}>
                        {d.email} • {d.phone} • Licence: <strong>{d.license_number || 'Not provided'}</strong>
                      </p>
                      <p style={{ fontSize: 14, marginTop: 6 }}>
                        <strong>Vehicle:</strong> {d.vehicle_year || ''} {d.vehicle_make || 'N/A'} {d.vehicle_model || ''}{' '}
                        ({d.vehicle_color || 'N/A'}) • Plate: <strong>{d.plate_number || 'N/A'}</strong> • Tier:{' '}
                        <strong>{d.vehicle_category}</strong>
                      </p>
                      {d.rejection_reason && (
                        <p style={{ fontSize: 13, color: '#DC2626', marginTop: 4 }}>
                          <strong>Rejection Note:</strong> {d.rejection_reason}
                        </p>
                      )}
                      <p style={{ fontSize: 13, color: '#6B647A', marginTop: 4 }}>
                        Driver Wallet: {formatMoney(d.driver_wallet_balance, symbol)} • Cash Comm. Owed:{' '}
                        <strong style={{ color: (d.cash_commission_owed || 0) > 0 ? '#D97706' : '#16A36A' }}>
                          {formatMoney(d.cash_commission_owed || 0, symbol)}
                        </strong>{' '}
                        • Total Earned: {formatMoney(d.total_earnings, symbol)} • Trips: {d.completed_trips}
                      </p>
                      <p style={{ fontSize: 12, color: '#6B647A', marginTop: 4 }}>
                        Licence Expiry: <strong>{d.license_expiry || 'Not set'}</strong> • Insurance Expiry:{' '}
                        <strong>{d.insurance_expiry || 'Not set'}</strong>
                      </p>
                    </div>

                    <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                      {(d.cash_commission_owed || 0) > 0 && (
                        <button
                          className="btn btn-secondary"
                          onClick={async () => {
                            await apiRequest(`/api/admin/drivers/${d.id}/settle-cash-commission`, {
                              method: 'POST',
                              token,
                            });
                            showToast(`Settled cash commission for ${d.full_name}`);
                            loadData(token, 'drivers');
                          }}
                        >
                          Settle Cash Comm.
                        </button>
                      )}
                      <button
                        className="btn btn-success"
                        onClick={async () => {
                          await apiRequest(`/api/admin/drivers/${d.id}/verify`, {
                            method: 'POST',
                            token,
                            body: { decision: 'approved' },
                          });
                          showToast(`Approved KYC for ${d.full_name}`);
                          loadData(token, 'drivers');
                        }}
                      >
                        <CheckCircle2 size={16} /> Approve KYC
                      </button>
                      <button
                        className="btn btn-danger"
                        onClick={() => {
                          setRejectModal({ driverId: d.id, name: d.full_name });
                          setRejectReason('Please upload clearer, valid KYC documents.');
                        }}
                      >
                        <XCircle size={16} /> Reject KYC
                      </button>
                    </div>
                  </div>

                  {/* KYC Documents Grid */}
                  <div style={{ marginTop: 14, paddingTop: 14, borderTop: '1px solid #EAE4F5' }}>
                    <div style={{ fontSize: 12, fontWeight: 700, color: '#6B647A', marginBottom: 10 }}>
                      UPLOADED KYC DOCUMENTS ({d.documents?.length || 0})
                    </div>
                    {!d.documents?.length ? (
                      <div style={{ fontSize: 13, color: '#6B647A' }}>No documents uploaded yet.</div>
                    ) : (
                      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(220px, 1fr))', gap: 12 }}>
                        {d.documents.map((doc: any) => (
                          <div
                            key={doc.id}
                            style={{
                              border: '1px solid #EAE4F5',
                              borderRadius: 12,
                              padding: 10,
                              background: '#F7F4FC',
                              display: 'flex',
                              flexDirection: 'column',
                              gap: 8,
                            }}
                          >
                            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                              <span style={{ fontSize: 12, fontWeight: 700 }}>{doc.doc_type.replace(/_/g, ' ')}</span>
                              <span
                                className={`badge ${
                                  doc.status === 'approved'
                                    ? 'badge-green'
                                    : doc.status === 'rejected'
                                    ? 'badge-red'
                                    : 'badge-amber'
                                }`}
                              >
                                {doc.status}
                              </span>
                            </div>
                            <div style={{ fontSize: 11, color: '#6B647A', wordBreak: 'break-all' }}>{doc.file_name}</div>
                            <div style={{ display: 'flex', gap: 6 }}>
                              <button
                                className="btn btn-secondary"
                                style={{ flex: 1, padding: '6px 8px', fontSize: 12 }}
                                onClick={() =>
                                  setDocPreviewUrl({
                                    url: `${doc.file_url}?token=${encodeURIComponent(token)}`,
                                    title: `${d.full_name} — ${doc.doc_type}`,
                                  })
                                }
                              >
                                <Eye size={14} /> View
                              </button>
                              <button
                                className="btn btn-success"
                                style={{ padding: '6px 8px', fontSize: 12 }}
                                onClick={async () => {
                                  await apiRequest(`/api/admin/drivers/${d.id}/documents/${doc.id}/review`, {
                                    method: 'POST',
                                    token,
                                    body: { status: 'approved' },
                                  });
                                  showToast(`Document ${doc.doc_type} approved`);
                                  loadData(token, 'drivers');
                                }}
                              >
                                ✓
                              </button>
                              <button
                                className="btn btn-danger"
                                style={{ padding: '6px 8px', fontSize: 12 }}
                                onClick={async () => {
                                  await apiRequest(`/api/admin/drivers/${d.id}/documents/${doc.id}/review`, {
                                    method: 'POST',
                                    token,
                                    body: { status: 'rejected', notes: 'Unclear or expired document' },
                                  });
                                  showToast(`Document ${doc.doc_type} rejected`);
                                  loadData(token, 'drivers');
                                }}
                              >
                                ✕
                              </button>
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              ))
            )}
          </div>
        )}

        {tab === 'users' && (
          <div className="card">
            <table>
              <thead>
                <tr>
                  <th>Name</th>
                  <th>Email / Phone</th>
                  <th>Active Mode</th>
                  <th>Passenger Wallet</th>
                  <th>Rating</th>
                  <th>Status</th>
                  <th>Action</th>
                </tr>
              </thead>
              <tbody>
                {users.map((u) => (
                  <tr key={u.id}>
                    <td style={{ fontWeight: 600 }}>{u.full_name}</td>
                    <td>
                      <div>{u.email}</div>
                      <div style={{ fontSize: 12, color: '#6B647A' }}>{u.phone}</div>
                    </td>
                    <td><span className="badge badge-purple">{u.active_mode}</span></td>
                    <td style={{ fontWeight: 600 }}>{formatMoney(u.passenger_wallet_balance, symbol)}</td>
                    <td>★ {u.rating_avg} ({u.rating_count})</td>
                    <td>
                      <span className={`badge ${u.is_suspended ? 'badge-red' : 'badge-green'}`}>
                        {u.is_suspended ? 'Suspended' : 'Active'}
                      </span>
                    </td>
                    <td>
                      <button
                        className={`btn ${u.is_suspended ? 'btn-secondary' : 'btn-danger'}`}
                        onClick={async () => {
                          await apiRequest(`/api/admin/users/${u.id}/suspend`, {
                            method: 'PATCH',
                            token,
                            body: { is_suspended: !u.is_suspended },
                          });
                          showToast(u.is_suspended ? 'User reactivated' : 'User suspended');
                          loadData(token, 'users');
                        }}
                      >
                        {u.is_suspended ? 'Unsuspend' : 'Suspend'}
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {tab === 'rides' && (
          <div className="card">
            <div style={{ display: 'flex', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8, marginBottom: 16 }}>
              <div style={{ display: 'flex', gap: 8 }}>
                {['all', 'active', 'requested', 'completed', 'cancelled'].map((f) => (
                  <button
                    key={f}
                    className={`btn ${rideFilter === f ? 'btn-primary' : 'btn-secondary'}`}
                    onClick={() => setRideFilter(f)}
                  >
                    {f.toUpperCase()}
                  </button>
                ))}
              </div>
              <button className="btn btn-secondary" onClick={() => downloadCsv('rides')}>
                <Download size={15} /> Export CSV
              </button>
            </div>
            <table>
              <thead>
                <tr>
                  <th>Ride</th>
                  <th>Passenger</th>
                  <th>Driver</th>
                  <th>Route</th>
                  <th>Fare / Comm.</th>
                  <th>Status</th>
                </tr>
              </thead>
              <tbody>
                {rides.map((r) => (
                  <tr key={r.id}>
                    <td>
                      <div style={{ fontWeight: 600 }}>{r.category}</div>
                      <div style={{ fontSize: 12, color: '#6B647A' }}>{r.id}</div>
                    </td>
                    <td>{r.passenger_name}</td>
                    <td>{r.driver_name || 'Unassigned'}</td>
                    <td style={{ maxWidth: 260 }}>
                      <div style={{ fontSize: 13 }}>{r.pickup_address}</div>
                      <div style={{ fontSize: 12, color: '#6B647A' }}>→ {r.dropoff_address}</div>
                    </td>
                    <td>
                      <div style={{ fontWeight: 600 }}>{formatMoney(r.total_fare, symbol)}</div>
                      <div style={{ fontSize: 12, color: '#6926D9' }}>Comm: {formatMoney(r.platform_commission, symbol)}</div>
                    </td>
                    <td>
                      <span className={`badge ${r.status === 'completed' ? 'badge-green' : r.status === 'cancelled' ? 'badge-red' : 'badge-purple'}`}>
                        {r.status}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {tab === 'couriers' && (
          <div className="card">
            <div style={{ display: 'flex', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8, marginBottom: 16 }}>
              <div style={{ display: 'flex', gap: 8 }}>
                {['all', 'active', 'finding_courier', 'delivered', 'cancelled'].map((f) => (
                  <button
                    key={f}
                    className={`btn ${courierFilter === f ? 'btn-primary' : 'btn-secondary'}`}
                    onClick={() => setCourierFilter(f)}
                  >
                    {f.replace('_', ' ').toUpperCase()}
                  </button>
                ))}
              </div>
              <button className="btn btn-secondary" onClick={() => downloadCsv('couriers')}>
                <Download size={15} /> Export CSV
              </button>
            </div>
            <table>
              <thead>
                <tr>
                  <th>Package</th>
                  <th>Sender / Courier</th>
                  <th>Recipient & Route</th>
                  <th>Fare / Comm.</th>
                  <th>PIN</th>
                  <th>Status</th>
                </tr>
              </thead>
              <tbody>
                {couriers.length === 0 ? (
                  <tr>
                    <td colSpan={6} style={{ color: '#6B647A' }}>No courier deliveries recorded yet.</td>
                  </tr>
                ) : (
                  couriers.map((c) => (
                    <tr key={c.id}>
                      <td>
                        <div style={{ fontWeight: 600 }}>{c.package_type} ({c.delivery_type})</div>
                        <div style={{ fontSize: 12, color: '#6B647A' }}>{c.package_description}</div>
                      </td>
                      <td>
                        <div>{c.sender_name}</div>
                        <div style={{ fontSize: 12, color: '#6B647A' }}>Courier: {c.courier_name || 'Unassigned'}</div>
                      </td>
                      <td style={{ maxWidth: 260 }}>
                        <div style={{ fontSize: 13 }}>{c.recipient_name} ({c.recipient_phone})</div>
                        <div style={{ fontSize: 12, color: '#6B647A' }}>{c.pickup_address} → {c.recipient_address}</div>
                      </td>
                      <td>
                        <div style={{ fontWeight: 600 }}>{formatMoney(c.estimated_fare, symbol)}</div>
                        <div style={{ fontSize: 12, color: '#6926D9' }}>Comm: {formatMoney(c.platform_commission, symbol)}</div>
                      </td>
                      <td>
                        <span className={`badge ${c.pin_verified ? 'badge-green' : 'badge-amber'}`}>
                          {c.pin_verified ? 'Verified' : 'Pending'}
                        </span>
                      </td>
                      <td>
                        <span className={`badge ${c.status === 'delivered' ? 'badge-green' : c.status === 'cancelled' ? 'badge-red' : 'badge-purple'}`}>
                          {c.status}
                        </span>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        )}

        {tab === 'transactions' && (
          <div className="card">
            <div style={{ display: 'flex', justifyContent: 'flex-end', marginBottom: 12 }}>
              <button className="btn btn-secondary" onClick={() => downloadCsv('transactions')}>
                <Download size={15} /> Export CSV
              </button>
            </div>
            <table>
              <thead>
                <tr>
                  <th>User</th>
                  <th>Wallet</th>
                  <th>Type</th>
                  <th>Amount</th>
                  <th>Balance After</th>
                  <th>Description</th>
                </tr>
              </thead>
              <tbody>
                {transactions.map((t) => (
                  <tr key={t.id}>
                    <td>
                      <div style={{ fontWeight: 600 }}>{t.full_name}</div>
                      <div style={{ fontSize: 12, color: '#6B647A' }}>{t.email}</div>
                    </td>
                    <td><span className="badge badge-purple">{t.wallet_type}</span></td>
                    <td>{t.type}</td>
                    <td style={{ fontWeight: 700, color: t.amount >= 0 ? '#16A36A' : '#DC2626' }}>
                      {formatMoney(t.amount, symbol)}
                    </td>
                    <td>{formatMoney(t.balance_after, symbol)}</td>
                    <td style={{ fontSize: 13 }}>{t.description}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {tab === 'withdrawals' && (
          <div className="card">
            <div style={{ display: 'flex', justifyContent: 'flex-end', marginBottom: 12 }}>
              <button className="btn btn-secondary" onClick={() => downloadCsv('withdrawals')}>
                <Download size={15} /> Export CSV
              </button>
            </div>
            <table>
              <thead>
                <tr>
                  <th>Driver</th>
                  <th>Bank Details</th>
                  <th>Amount</th>
                  <th>Status</th>
                  <th>Actions</th>
                </tr>
              </thead>
              <tbody>
                {withdrawals.map((w) => (
                  <tr key={w.id}>
                    <td>
                      <div style={{ fontWeight: 600 }}>{w.full_name}</div>
                      <div style={{ fontSize: 12, color: '#6B647A' }}>{w.email}</div>
                    </td>
                    <td>
                      <div>{w.bank_name} • {w.account_number}</div>
                      <div style={{ fontSize: 12, color: '#6B647A' }}>{w.account_name}</div>
                    </td>
                    <td style={{ fontWeight: 700 }}>{formatMoney(w.amount, symbol)}</td>
                    <td>
                      <span className={`badge ${w.status === 'paid' ? 'badge-green' : w.status === 'rejected' ? 'badge-red' : 'badge-amber'}`}>
                        {w.status}
                      </span>
                    </td>
                    <td style={{ display: 'flex', gap: 8 }}>
                      {w.status === 'pending' && (
                        <>
                          <button
                            className="btn btn-success"
                            onClick={async () => {
                              await apiRequest(`/api/admin/withdrawals/${w.id}/process`, {
                                method: 'POST',
                                token,
                                body: { status: 'paid', admin_note: 'Paid by admin' },
                              });
                              showToast('Marked payout as paid');
                              loadData(token, 'withdrawals');
                            }}
                          >
                            Mark Paid
                          </button>
                          <button
                            className="btn btn-danger"
                            onClick={async () => {
                              await apiRequest(`/api/admin/withdrawals/${w.id}/process`, {
                                method: 'POST',
                                token,
                                body: { status: 'rejected', admin_note: 'Invalid bank details' },
                              });
                              showToast('Rejected & refunded driver wallet');
                              loadData(token, 'withdrawals');
                            }}
                          >
                            Reject
                          </button>
                        </>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {tab === 'gateways' && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>
            <div style={{ background: '#EDE7FA', padding: 14, borderRadius: 12, fontSize: 13, color: '#4515A5' }}>
              <strong>Security Notice:</strong> API keys and Webhook signing secrets are encrypted at rest with AES-256-GCM and never returned in plain text after saving. Leave secret fields blank to keep existing stored credentials.
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(360px, 1fr))', gap: 16 }}>
              {gateways.map((gw) => {
                const draft = gwDrafts[gw.provider] || {};
                const fullWebhookUrl = `${window.location.origin}${gw.webhook_path}`;
                return (
                  <form
                    key={gw.provider}
                    className="card"
                    onSubmit={async (e) => {
                      e.preventDefault();
                      try {
                        await apiRequest(`/api/admin/payment-gateways/${gw.provider}`, {
                          method: 'PUT',
                          token,
                          body: {
                            is_enabled: Boolean(draft.is_enabled),
                            mode: draft.mode || 'sandbox',
                            api_base_url: draft.api_base_url || '',
                            public_key: draft.public_key || '',
                            secret_key: draft.secret_key || undefined,
                            webhook_secret: draft.webhook_secret || undefined,
                          },
                        });
                        showToast(`${gw.display_name} configuration saved securely`);
                        loadData(token, 'gateways');
                      } catch (err: any) {
                        showToast(err.message);
                      }
                    }}
                  >
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
                      <div>
                        <h3 style={{ fontSize: 17, fontWeight: 800 }}>{gw.display_name}</h3>
                        <span className={`badge ${gw.has_secret_key ? 'badge-green' : 'badge-gray'}`} style={{ marginTop: 4 }}>
                          {gw.has_secret_key ? `Secret Saved (${gw.secret_key_mask})` : 'Not Configured'}
                        </span>
                      </div>
                      <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13, fontWeight: 700, cursor: 'pointer' }}>
                        <input
                          type="checkbox"
                          style={{ width: 'auto' }}
                          checked={Boolean(draft.is_enabled)}
                          onChange={(e) =>
                            setGwDrafts((prev) => ({
                              ...prev,
                              [gw.provider]: { ...draft, is_enabled: e.target.checked },
                            }))
                          }
                        />
                        Enabled
                      </label>
                    </div>

                    <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                      <div>
                        <label style={{ display: 'block', fontSize: 11, fontWeight: 700, color: '#6B647A', marginBottom: 4 }}>Environment Mode</label>
                        <select
                          value={draft.mode || 'sandbox'}
                          onChange={(e) =>
                            setGwDrafts((prev) => ({
                              ...prev,
                              [gw.provider]: { ...draft, mode: e.target.value },
                            }))
                          }
                        >
                          <option value="sandbox">Sandbox / Test</option>
                          <option value="live">Live Production</option>
                        </select>
                      </div>

                      <div>
                        <label style={{ display: 'block', fontSize: 11, fontWeight: 700, color: '#6B647A', marginBottom: 4 }}>API Base URL</label>
                        <input
                          value={draft.api_base_url || ''}
                          onChange={(e) =>
                            setGwDrafts((prev) => ({
                              ...prev,
                              [gw.provider]: { ...draft, api_base_url: e.target.value },
                            }))
                          }
                          placeholder="https://api..."
                        />
                      </div>

                      <div>
                        <label style={{ display: 'block', fontSize: 11, fontWeight: 700, color: '#6B647A', marginBottom: 4 }}>Merchant / Public Key</label>
                        <input
                          value={draft.public_key || ''}
                          onChange={(e) =>
                            setGwDrafts((prev) => ({
                              ...prev,
                              [gw.provider]: { ...draft, public_key: e.target.value },
                            }))
                          }
                          placeholder="Merchant ID or Public Key"
                        />
                      </div>

                      <div>
                        <label style={{ display: 'block', fontSize: 11, fontWeight: 700, color: '#6B647A', marginBottom: 4 }}>
                          API Secret Key {gw.has_secret_key ? `(Current: ${gw.secret_key_mask})` : ''}
                        </label>
                        <input
                          type="password"
                          value={draft.secret_key || ''}
                          onChange={(e) =>
                            setGwDrafts((prev) => ({
                              ...prev,
                              [gw.provider]: { ...draft, secret_key: e.target.value },
                            }))
                          }
                          placeholder={gw.has_secret_key ? 'Leave blank to keep current secret' : 'Enter API Secret Key'}
                        />
                      </div>

                      <div>
                        <label style={{ display: 'block', fontSize: 11, fontWeight: 700, color: '#6B647A', marginBottom: 4 }}>
                          Webhook Signing Secret (HMAC-SHA256) {gw.has_webhook_secret ? `(Current: ${gw.webhook_secret_mask})` : ''}
                        </label>
                        <input
                          type="password"
                          value={draft.webhook_secret || ''}
                          onChange={(e) =>
                            setGwDrafts((prev) => ({
                              ...prev,
                              [gw.provider]: { ...draft, webhook_secret: e.target.value },
                            }))
                          }
                          placeholder={gw.has_webhook_secret ? 'Leave blank to keep current webhook secret' : 'Enter Webhook Signing Secret'}
                        />
                      </div>

                      <div style={{ background: '#F7F4FC', padding: 10, borderRadius: 10, border: '1px solid #EAE4F5' }}>
                        <div style={{ fontSize: 11, fontWeight: 700, color: '#6B647A', marginBottom: 4 }}>Webhook Callback Endpoint</div>
                        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                          <code style={{ fontSize: 11, wordBreak: 'break-all' }}>{fullWebhookUrl}</code>
                          <button
                            type="button"
                            className="btn btn-secondary"
                            style={{ padding: '4px 8px', fontSize: 11 }}
                            onClick={() => {
                              navigator.clipboard?.writeText(fullWebhookUrl);
                              showToast('Webhook URL copied');
                            }}
                          >
                            <Copy size={12} /> Copy
                          </button>
                        </div>
                      </div>

                      <button className="btn btn-primary" type="submit" style={{ marginTop: 4 }}>
                        Save {gw.display_name}
                      </button>
                    </div>
                  </form>
                );
              })}
            </div>

            {/* Webhook Audit Log */}
            <div className="card">
              <h3 style={{ fontSize: 17, fontWeight: 800, marginBottom: 12 }}>Recent Verified Webhook Events</h3>
              {webhookLogs.length === 0 ? (
                <div style={{ fontSize: 13, color: '#6B647A' }}>No webhooks received yet.</div>
              ) : (
                <table>
                  <thead>
                    <tr>
                      <th>Provider</th>
                      <th>Event ID</th>
                      <th>Type</th>
                      <th>Signature</th>
                      <th>Status</th>
                      <th>Received</th>
                    </tr>
                  </thead>
                  <tbody>
                    {webhookLogs.map((l) => (
                      <tr key={l.id}>
                        <td style={{ fontWeight: 700 }}>{l.provider}</td>
                        <td style={{ fontSize: 12 }}>{l.external_event_id}</td>
                        <td>{l.event_type}</td>
                        <td>
                          <span className={`badge ${l.signature_valid ? 'badge-green' : 'badge-red'}`}>
                            {l.signature_valid ? 'Valid HMAC' : 'Rejected'}
                          </span>
                        </td>
                        <td><span className="badge badge-purple">{l.status}</span></td>
                        <td style={{ fontSize: 12 }}>{l.created_at}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
          </div>
        )}

        {tab === 'sos' && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
            {sosAlerts.length === 0 ? (
              <div className="card">No SOS emergency alerts recorded.</div>
            ) : (
              sosAlerts.map((a) => (
                <div key={a.id} className="card" style={{ borderColor: a.status === 'active' ? '#DC2626' : '#EAE4F5' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                    <div>
                      <span className={`badge ${a.status === 'active' ? 'badge-red' : 'badge-green'}`} style={{ marginRight: 8 }}>
                        {a.status.toUpperCase()}
                      </span>
                      <strong>{a.full_name}</strong> ({a.phone}) • {a.user_mode}
                    </div>
                    {a.status === 'active' && (
                      <button
                        className="btn btn-success"
                        onClick={async () => {
                          await apiRequest(`/api/admin/sos/${a.id}`, {
                            method: 'PATCH',
                            token,
                            body: { status: 'resolved' },
                          });
                          showToast('SOS alert marked resolved');
                          loadData(token, 'sos');
                        }}
                      >
                        Mark Resolved
                      </button>
                    )}
                  </div>
                  <p style={{ marginTop: 8, fontSize: 14 }}>{a.note}</p>
                  <p style={{ marginTop: 4, fontSize: 12, color: '#6B647A' }}>
                    GPS: {a.lat != null ? `${a.lat}, ${a.lng}` : 'Unavailable'} • Ride: {a.ride_id || '—'} • Courier: {a.courier_id || '—'}
                  </p>
                </div>
              ))
            )}
          </div>
        )}

        {tab === 'marketing' && (
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(340px, 1fr))', gap: 18 }}>
            <div className="card">
              <h2 style={{ fontSize: 18, fontWeight: 800, marginBottom: 12 }}>Promo Codes (GMD)</h2>
              <form
                style={{ display: 'flex', flexDirection: 'column', gap: 10, marginBottom: 16 }}
                onSubmit={async (e) => {
                  e.preventDefault();
                  try {
                    await apiRequest('/api/admin/promos', {
                      method: 'POST',
                      token,
                      body: {
                        code: promoCode,
                        discount_percent: Number(promoPct),
                        max_discount_gmd: Number(promoMax),
                      },
                    });
                    setPromoCode('');
                    showToast('Promo code created');
                    loadData(token, 'marketing');
                  } catch (err: any) {
                    showToast(err.message);
                  }
                }}
              >
                <input placeholder="Code (e.g. SERREKUNDA15)" value={promoCode} onChange={(e) => setPromoCode(e.target.value)} required />
                <div style={{ display: 'flex', gap: 8 }}>
                  <input type="number" placeholder="Discount %" value={promoPct} onChange={(e) => setPromoPct(e.target.value)} required />
                  <input type="number" placeholder={`Max (${symbol})`} value={promoMax} onChange={(e) => setPromoMax(e.target.value)} required />
                </div>
                <button className="btn btn-primary" type="submit">Create Promo Code</button>
              </form>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                {promos.map((p) => (
                  <div key={p.id} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: 10, borderRadius: 10, background: '#F7F4FC' }}>
                    <div>
                      <strong>{p.code}</strong> — {p.discount_percent}% off (max {formatMoney(p.max_discount_gmd, symbol)})
                      <div style={{ fontSize: 11, color: '#6B647A' }}>Used {p.uses_count} times</div>
                    </div>
                    <button
                      className="btn btn-danger"
                      style={{ padding: '6px 10px', fontSize: 12 }}
                      onClick={async () => {
                        await apiRequest(`/api/admin/promos/${p.id}`, { method: 'DELETE', token });
                        showToast(`Deleted ${p.code}`);
                        loadData(token, 'marketing');
                      }}
                    >
                      Delete
                    </button>
                  </div>
                ))}
              </div>
            </div>

            <div className="card">
              <h2 style={{ fontSize: 18, fontWeight: 800, marginBottom: 12 }}>Broadcast Announcements</h2>
              <form
                style={{ display: 'flex', flexDirection: 'column', gap: 10, marginBottom: 16 }}
                onSubmit={async (e) => {
                  e.preventDefault();
                  await apiRequest('/api/admin/announcements', {
                    method: 'POST',
                    token,
                    body: { title: annTitle, body: annBody, target: annTarget },
                  });
                  setAnnTitle('');
                  setAnnBody('');
                  showToast('Announcement published');
                  loadData(token, 'marketing');
                }}
              >
                <input placeholder="Announcement title" value={annTitle} onChange={(e) => setAnnTitle(e.target.value)} required />
                <textarea rows={3} placeholder="Message for riders/drivers..." value={annBody} onChange={(e) => setAnnBody(e.target.value)} required />
                <select value={annTarget} onChange={(e) => setAnnTarget(e.target.value as any)}>
                  <option value="all">All Users</option>
                  <option value="passengers">Passengers Only</option>
                  <option value="drivers">Drivers Only</option>
                </select>
                <button className="btn btn-primary" type="submit">Publish Announcement</button>
              </form>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                {announcements.map((a) => (
                  <div key={a.id} style={{ padding: 10, borderRadius: 10, background: '#F7F4FC' }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                      <strong>{a.title}</strong>
                      <span className="badge badge-purple">{a.target}</span>
                    </div>
                    <div style={{ fontSize: 12, color: '#6B647A', marginTop: 4 }}>{a.body}</div>
                  </div>
                ))}
              </div>
            </div>
          </div>
        )}

        {tab === 'tickets' && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
            {tickets.map((t) => (
              <div key={t.id} className="card">
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <div>
                    <span className="badge badge-purple" style={{ marginRight: 8 }}>{t.user_mode}</span>
                    <strong>{t.subject}</strong> — <span style={{ color: '#6B647A' }}>{t.full_name}</span>
                  </div>
                  <span className={`badge ${t.status === 'resolved' ? 'badge-green' : 'badge-amber'}`}>{t.status}</span>
                </div>
                <p style={{ marginTop: 8, fontSize: 14 }}>{t.description}</p>
                {t.admin_response && (
                  <p style={{ marginTop: 8, fontSize: 13, color: '#4515A5' }}>
                    <strong>Admin Response:</strong> {t.admin_response}
                  </p>
                )}
                <div style={{ marginTop: 12, display: 'flex', gap: 8 }}>
                  <button
                    className="btn btn-primary"
                    onClick={() => {
                      setTicketModal(t);
                      setTicketReply(t.admin_response || 'Issue reviewed and resolved by TunksGo Operations.');
                    }}
                  >
                    Respond & Resolve
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}

        {tab === 'settings' && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 20, maxWidth: 880 }}>
            {/* Structured Fees & Commission Form */}
            <form
              className="card"
              onSubmit={async (e) => {
                e.preventDefault();
                await apiRequest('/api/admin/settings', {
                  method: 'PUT',
                  token,
                  body: settings,
                });
                showToast('All platform fees & settings saved!');
              }}
            >
              <h2 style={{ fontSize: 18, fontWeight: 800, marginBottom: 14 }}>
                Platform Market, Commission & Surge
              </h2>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: 12, marginBottom: 20 }}>
                <SettingField label="Country Name" k="country_name" settings={settings} setSettings={setSettings} />
                <SettingField label="Currency Code" k="currency_code" settings={settings} setSettings={setSettings} />
                <SettingField label="Currency Symbol" k="currency_symbol" settings={settings} setSettings={setSettings} />
                <SettingField label="Ride Commission (0.20 = 20%)" k="commission_rate" settings={settings} setSettings={setSettings} />
                <SettingField label="Courier Commission (0.20 = 20%)" k="courier_commission_rate" settings={settings} setSettings={setSettings} />
                <SettingField label="Surge Multiplier (1.0 = Normal)" k="surge_multiplier" settings={settings} setSettings={setSettings} />
                <SettingField label={`Max Cash Comm. Limit (${symbol})`} k="max_cash_commission_limit" settings={settings} setSettings={setSettings} />
              </div>

              <h3 style={{ fontSize: 15, fontWeight: 800, marginBottom: 10 }}>Ride Category Pricing ({symbol})</h3>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: 12, marginBottom: 20 }}>
                {['economy', 'comfort', 'premium', 'xl'].map((tier) => (
                  <div key={tier} style={{ padding: 12, borderRadius: 12, background: '#F7F4FC', border: '1px solid #EAE4F5' }}>
                    <div style={{ fontWeight: 800, textTransform: 'uppercase', fontSize: 12, color: '#6926D9', marginBottom: 8 }}>
                      {tier}
                    </div>
                    <SettingField label={`Base Fare (${symbol})`} k={`base_fare_${tier}`} settings={settings} setSettings={setSettings} />
                    <SettingField label={`Per km (${symbol})`} k={`per_km_${tier}`} settings={settings} setSettings={setSettings} />
                    <SettingField label={`Per min (${symbol})`} k={`per_min_${tier}`} settings={settings} setSettings={setSettings} />
                  </div>
                ))}
              </div>

              <h3 style={{ fontSize: 15, fontWeight: 800, marginBottom: 10 }}>Courier Delivery Pricing ({symbol})</h3>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 12, marginBottom: 18 }}>
                <div style={{ padding: 12, borderRadius: 12, background: '#F7F4FC', border: '1px solid #EAE4F5' }}>
                  <div style={{ fontWeight: 800, fontSize: 12, color: '#6926D9', marginBottom: 8 }}>STANDARD COURIER</div>
                  <SettingField label={`Base Fee (${symbol})`} k="courier_base_standard" settings={settings} setSettings={setSettings} />
                  <SettingField label={`Per km (${symbol})`} k="courier_per_km_standard" settings={settings} setSettings={setSettings} />
                </div>
                <div style={{ padding: 12, borderRadius: 12, background: '#F7F4FC', border: '1px solid #EAE4F5' }}>
                  <div style={{ fontWeight: 800, fontSize: 12, color: '#4515A5', marginBottom: 8 }}>EXPRESS COURIER</div>
                  <SettingField label={`Base Fee (${symbol})`} k="courier_base_express" settings={settings} setSettings={setSettings} />
                  <SettingField label={`Per km (${symbol})`} k="courier_per_km_express" settings={settings} setSettings={setSettings} />
                </div>
              </div>

              <button className="btn btn-primary" type="submit">
                Save All Fees & Pricing
              </button>
            </form>

            {/* Admin Accounts & Security */}
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(320px, 1fr))', gap: 16 }}>
              <form
                className="card"
                onSubmit={async (e) => {
                  e.preventDefault();
                  try {
                    await apiRequest('/api/admin/change-password', {
                      method: 'POST',
                      token,
                      body: { current_password: curPw, new_password: nextPw },
                    });
                    setCurPw('');
                    setNextPw('');
                    showToast('Admin password updated successfully.');
                  } catch (err: any) {
                    showToast(err.message);
                  }
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 12 }}>
                  <KeyRound size={18} color="#6926D9" />
                  <h3 style={{ fontSize: 16, fontWeight: 800 }}>Change Admin Password</h3>
                </div>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                  <input type="password" placeholder="Current password" value={curPw} onChange={(e) => setCurPw(e.target.value)} required />
                  <input type="password" placeholder="New password (8+ chars)" value={nextPw} onChange={(e) => setNextPw(e.target.value)} required />
                  <button className="btn btn-primary" type="submit">Update Password</button>
                </div>
              </form>

              {adminUser?.role === 'super_admin' && (
                <form
                  className="card"
                  onSubmit={async (e) => {
                    e.preventDefault();
                    try {
                      await apiRequest('/api/admin/admins', {
                        method: 'POST',
                        token,
                        body: {
                          full_name: newAdminName,
                          email: newAdminEmail,
                          phone: newAdminPhone,
                          password: newAdminPassword,
                          role: 'admin',
                        },
                      });
                      setNewAdminName('');
                      setNewAdminEmail('');
                      setNewAdminPhone('+220');
                      setNewAdminPassword('');
                      showToast('New admin account created.');
                      loadData(token, 'settings');
                    } catch (err: any) {
                      showToast(err.message);
                    }
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 12 }}>
                    <UserPlus size={18} color="#6926D9" />
                    <h3 style={{ fontSize: 16, fontWeight: 800 }}>Add Team Admin ({admins.length} active)</h3>
                  </div>
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                    <input placeholder="Full Name" value={newAdminName} onChange={(e) => setNewAdminName(e.target.value)} required />
                    <input type="email" placeholder="Email" value={newAdminEmail} onChange={(e) => setNewAdminEmail(e.target.value)} required />
                    <input placeholder="Phone (+220...)" value={newAdminPhone} onChange={(e) => setNewAdminPhone(e.target.value)} required />
                    <input type="password" placeholder="Password (8+ chars)" value={newAdminPassword} onChange={(e) => setNewAdminPassword(e.target.value)} required />
                    <button className="btn btn-secondary" type="submit">Create Admin Account</button>
                  </div>
                </form>
              )}
            </div>
          </div>
        )}
      </main>

      {/* Reject KYC Modal */}
      {rejectModal && (
        <ModalBackdrop onClose={() => setRejectModal(null)}>
          <h3 style={{ fontSize: 18, fontWeight: 800, marginBottom: 8 }}>Reject KYC: {rejectModal.name}</h3>
          <p style={{ fontSize: 13, color: '#6B647A', marginBottom: 12 }}>
            Provide a clear reason so the driver knows which document to re-upload.
          </p>
          <textarea
            rows={3}
            value={rejectReason}
            onChange={(e) => setRejectReason(e.target.value)}
            style={{ marginBottom: 14 }}
          />
          <div style={{ display: 'flex', gap: 10, justifyContent: 'flex-end' }}>
            <button className="btn btn-secondary" onClick={() => setRejectModal(null)}>Cancel</button>
            <button
              className="btn btn-danger"
              onClick={async () => {
                await apiRequest(`/api/admin/drivers/${rejectModal.driverId}/verify`, {
                  method: 'POST',
                  token,
                  body: { decision: 'rejected', reason: rejectReason },
                });
                showToast(`Rejected KYC for ${rejectModal.name}`);
                setRejectModal(null);
                loadData(token, 'drivers');
              }}
            >
              Confirm Rejection
            </button>
          </div>
        </ModalBackdrop>
      )}

      {/* Document Lightbox Modal */}
      {docPreviewUrl && (
        <ModalBackdrop onClose={() => setDocPreviewUrl(null)}>
          <h3 style={{ fontSize: 16, fontWeight: 800, marginBottom: 12 }}>{docPreviewUrl.title}</h3>
          <img
            src={docPreviewUrl.url}
            alt={docPreviewUrl.title}
            style={{ width: '100%', maxHeight: 420, objectFit: 'contain', borderRadius: 12, background: '#F7F4FC' }}
          />
          <div style={{ display: 'flex', justifyContent: 'space-between', marginTop: 12 }}>
            <a href={docPreviewUrl.url} target="_blank" rel="noreferrer" className="btn btn-secondary" style={{ textDecoration: 'none' }}>
              Open Original File
            </a>
            <button className="btn btn-primary" onClick={() => setDocPreviewUrl(null)}>Close</button>
          </div>
        </ModalBackdrop>
      )}

      {/* Resolve Ticket Modal */}
      {ticketModal && (
        <ModalBackdrop onClose={() => setTicketModal(null)}>
          <h3 style={{ fontSize: 18, fontWeight: 800, marginBottom: 8 }}>Resolve Ticket: {ticketModal.subject}</h3>
          <p style={{ fontSize: 13, color: '#6B647A', marginBottom: 10 }}>{ticketModal.description}</p>
          <textarea
            rows={3}
            value={ticketReply}
            onChange={(e) => setTicketReply(e.target.value)}
            style={{ marginBottom: 14 }}
          />
          <div style={{ display: 'flex', gap: 10, justifyContent: 'flex-end' }}>
            <button className="btn btn-secondary" onClick={() => setTicketModal(null)}>Cancel</button>
            <button
              className="btn btn-primary"
              onClick={async () => {
                await apiRequest(`/api/admin/tickets/${ticketModal.id}`, {
                  method: 'PATCH',
                  token,
                  body: { status: 'resolved', admin_response: ticketReply },
                });
                showToast('Ticket marked as resolved.');
                setTicketModal(null);
                loadData(token, 'tickets');
              }}
            >
              Send & Resolve
            </button>
          </div>
        </ModalBackdrop>
      )}
    </div>
  );
}

function SettingField({
  label,
  k,
  settings,
  setSettings,
}: {
  label: string;
  k: string;
  settings: Record<string, string>;
  setSettings: React.Dispatch<React.SetStateAction<Record<string, string>>>;
}) {
  return (
    <div style={{ marginBottom: 8 }}>
      <label style={{ display: 'block', fontSize: 11, fontWeight: 600, color: '#6B647A', marginBottom: 4 }}>{label}</label>
      <input
        value={settings[k] ?? ''}
        onChange={(e) => setSettings((prev) => ({ ...prev, [k]: e.target.value }))}
      />
    </div>
  );
}

function ModalBackdrop({ children, onClose }: { children: React.ReactNode; onClose: () => void }) {
  return (
    <div
      onClick={onClose}
      style={{
        position: 'fixed',
        inset: 0,
        background: 'rgba(23, 19, 33, 0.55)',
        display: 'grid',
        placeItems: 'center',
        padding: 20,
        zIndex: 1000,
      }}
    >
      <div
        className="card"
        onClick={(e) => e.stopPropagation()}
        style={{ width: '100%', maxWidth: 520, padding: 24 }}
      >
        {children}
      </div>
    </div>
  );
}

function KpiCard({
  label,
  value,
  accent,
  onClick,
}: {
  label: string;
  value: string | number;
  accent?: string;
  onClick?: () => void;
}) {
  return (
    <div
      className="card"
      onClick={onClick}
      style={{ cursor: onClick ? 'pointer' : 'default' }}
    >
      <div style={{ fontSize: 13, color: '#6B647A', fontWeight: 600 }}>{label}</div>
      <div style={{ fontSize: 24, fontWeight: 800, marginTop: 8, color: accent || '#171321' }}>{value}</div>
    </div>
  );
}
