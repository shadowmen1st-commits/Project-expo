import React, { lazy, Suspense, useEffect } from 'react';
import { BrowserRouter, Routes, Route, Navigate, useLocation, useNavigate } from 'react-router-dom';
import { Capacitor } from '@capacitor/core';
import { AuthProvider, useAuth } from './context/AuthContext';
import { XCircle } from 'lucide-react';
import BrandLogo from './components/BrandLogo';

const LandingPage = lazy(() => import('./pages/LandingPage'));
const PricingPage = lazy(() => import('./pages/PricingPage'));
const ServicesPage = lazy(() => import('./pages/ServicesPage'));
const HowItWorksPage = lazy(() => import('./pages/HowItWorksPage'));
const ForWorkersPage = lazy(() => import('./pages/ForWorkersPage'));
const Login = lazy(() => import('./pages/Login'));
const Register = lazy(() => import('./pages/Register'));
const PrivacyPolicyPage = lazy(() => import('./pages/PrivacyPolicyPage'));
const DeleteAccountPage = lazy(() => import('./pages/DeleteAccountPage'));
const CustomerHome = lazy(() => import('./pages/CustomerHome').then(module => ({ default: module.CustomerHome })));
const WorkerDashboard = lazy(() => import('./pages/WorkerDashboard'));
const WorkerOnboarding = lazy(() => import('./pages/WorkerOnboarding'));
const AdminDashboard = lazy(() => import('./pages/AdminDashboard'));
const OAuthCallback = lazy(() => import('./pages/OAuthCallback'));
const SupportPortal = lazy(() => import('./pages/SupportPortal'));
const WorkerVerificationPage = lazy(() => import('./pages/WorkerVerificationPage'));
const AdminWorkerVerificationsPage = lazy(() => import('./pages/AdminWorkerVerificationsPage'));
const CompanyDashboard = lazy(() => import('./pages/CompanyDashboard'));
const CompanyRegister = lazy(() => import('./pages/CompanyRegister'));
const CompanyVerification = lazy(() => import('./pages/CompanyVerification'));
const AdminCompanyVerification = lazy(() => import('./pages/AdminCompanyVerification'));
const LiveTrackingPage = lazy(() => import('./pages/LiveTrackingPage'));
const BookingDetailsPage = lazy(() => import('./pages/BookingDetailsPage'));

const AdminRouteFallback = () => {
    const { pathname } = useLocation();
    const heading = pathname === '/bookings'
        ? 'All Bookings'
        : pathname === '/admin/worker-verifications'
            ? 'Worker Onboarding Verification Queue'
            : 'Platform Metrics Dashboard';

    return (
        <div className="min-h-screen bg-[#FAF6F0] text-[#1C1917] flex flex-col lg:flex-row font-sans" aria-busy="true">
            <aside className="w-full lg:w-64 border-r border-[#E7E0D8] bg-white px-6 py-6 shrink-0 shadow-sm">
                <div className="flex items-center gap-3">
                    <BrandLogo size="sm" />
                    <span className="bg-[#FEF2F2] text-[#DC2626] text-[8px] font-extrabold uppercase px-1.5 py-0.5 rounded border border-[#FCA5A5]">Admin</span>
                </div>
                <div className="mt-8 space-y-3" aria-hidden="true">
                    <div className="h-9 rounded-xl bg-[#FEFCE8] animate-pulse" />
                    <div className="h-9 rounded-xl bg-[#FAF6F0] animate-pulse" />
                    <div className="h-9 rounded-xl bg-[#FAF6F0] animate-pulse" />
                </div>
            </aside>
            <main className="flex-grow p-6 lg:p-8">
                <h1 className="text-xl font-extrabold text-[#1C1917]">{heading}</h1>
                <div className="mt-6 grid grid-cols-2 md:grid-cols-5 gap-4" aria-hidden="true">
                    {Array.from({ length: 5 }, (_, index) => (
                        <div key={index} className="h-24 rounded-2xl border border-[#E7E0D8] bg-white animate-pulse" />
                    ))}
                </div>
                <div className="mt-6 h-72 rounded-3xl border border-[#E7E0D8] bg-white animate-pulse" aria-hidden="true" />
            </main>
        </div>
    );
};

const RouteLoadingFallback = () => {
    const { pathname } = useLocation();
    if (pathname.startsWith('/admin') || pathname === '/bookings') return <AdminRouteFallback />;
    return (
        <div className="min-h-screen bg-[#0B192C] flex items-center justify-center" aria-busy="true">
            <div className="flex flex-col items-center gap-4">
                <div className="animate-pulse"><BrandLogo size="lg" showWordmark={false} /></div>
                <span className="text-[#FFF7E6] text-sm font-semibold tracking-wide">Loading SHADOWMEN...</span>
            </div>
        </div>
    );
};

/* ─── Route guard ─── */
const ProtectedRoute = ({ children, allowedRoles, loginPath = '/account/login' }) => {
    const { user, loading } = useAuth();
    if (loading) {
        if (allowedRoles?.includes('ADMIN')) return <AdminRouteFallback />;
        return (<div className="min-h-screen bg-[#0B192C] flex items-center justify-center">
        <div className="flex flex-col items-center gap-4">
          <div className="animate-pulse">
            <BrandLogo size="lg" showWordmark={false} />
          </div>
          <span className="text-[#FFF7E6] text-sm font-semibold tracking-wide">Loading SHADOWMEN…</span>
        </div>
      </div>);
    }
    if (!user)
        return <Navigate to={loginPath} replace/>;
    if (allowedRoles && !allowedRoles.includes(user.role)) {
        if (user.role === 'ADMIN' || user.role === 'SUPER_ADMIN')
            return <Navigate to="/admin" replace/>;
        if (user.role === 'WORKER')
            return <Navigate to="/worker" replace/>;
        if (user.role === 'COMPANY')
            return <Navigate to="/company" replace/>;
        return <Navigate to="/dashboard" replace/>;
    }
    return <>{children}</>;
};

const CustomerRouteGuard = ({ children }) => {
    const { user, loading } = useAuth();
    if (loading) {
        return (
            <div className="min-h-screen bg-[#FFF7E6] flex flex-col items-center justify-center gap-4">
                <BrandLogo size="md" showWordmark={false} />
                <div className="w-8 h-8 border-4 border-[#FF7A00] border-t-transparent rounded-full animate-spin"></div>
            </div>
        );
    }
    if (!user) {
        return <>{children}</>;
    }
    if (user.role === 'ADMIN' || user.role === 'SUPER_ADMIN')
        return <Navigate to="/admin" replace/>;
    if (user.role === 'WORKER')
        return <Navigate to="/worker" replace/>;
    if (user.role === 'COMPANY')
        return <Navigate to="/company" replace/>;
    if (user.role !== 'CUSTOMER')
        return <Navigate to="/account/login" replace/>;
    return <>{children}</>;
};

const CompanyRouteGuard = ({ children, isVerificationPage = false }) => {
    const { user, loading } = useAuth();
    if (loading) {
        return (
            <div className="min-h-screen bg-[#FFF7E6] flex flex-col items-center justify-center gap-4">
                <BrandLogo size="md" showWordmark={false} />
                <div className="w-8 h-8 border-4 border-[#FF7A00] border-t-transparent rounded-full animate-spin"></div>
            </div>
        );
    }
    if (!user) {
        return <Navigate to="/account/login" replace />;
    }
    if (user.role !== 'COMPANY') {
        return <Navigate to="/" replace />;
    }
    if (user.status === 'SUSPENDED') {
        return <Navigate to="/company/suspended" replace />;
    }
    return <>{children}</>;
};

function CompanySuspended() {
    return (
        <div className="min-h-screen bg-[#FFFCF5] flex items-center justify-center p-8 text-[#171717] font-sans">
            <div className="max-w-md w-full bg-white border border-red-100 rounded-3xl p-8 shadow-sm text-center space-y-6">
                <div className="w-16 h-16 bg-red-50 text-red-600 rounded-full flex items-center justify-center mx-auto">
                    <XCircle className="w-8 h-8" />
                </div>
                <h1 className="text-2xl font-black">Account Suspended</h1>
                <p className="text-sm text-[#78716C]">
                    Your company account has been suspended by the administrator. Please contact our support team to resolve this issue.
                </p>
                <button 
                    onClick={() => window.location.href = '/support'}
                    className="w-full bg-[#F97316] hover:bg-orange-600 text-white font-bold py-3 rounded-xl cursor-pointer"
                >
                    Contact Support
                </button>
            </div>
        </div>
    );
}

/* ─── Routes ─── */
function AppRoutes() {
    return (<Suspense fallback={<RouteLoadingFallback />}>
      <Routes>
      {/* ── Public ── */}
      <Route path="/" element={<LandingPage />}/>
      <Route path="/services" element={<ServicesPage />}/>
      <Route path="/how-it-works" element={<HowItWorksPage />}/>
      <Route path="/for-workers" element={<ForWorkersPage />}/>
      <Route path="/pricing" element={<PricingPage />}/>
      <Route path="/privacy-policy" element={<PrivacyPolicyPage />}/>
      <Route path="/delete-account" element={<DeleteAccountPage />}/>
      <Route path="/login" element={<Login allowedRoles={['CUSTOMER', 'ADMIN', 'SUPER_ADMIN']} />}/>
      <Route path="/worker/login" element={<Login requiredRole="WORKER" />}/>
      <Route path="/account/login" element={<Login />}/>
      <Route path="/register" element={<Register />}/>
      <Route path="/register/company" element={<CompanyRegister />}/>
      <Route path="/auth/oauth/callback" element={<OAuthCallback />}/>

      {/* ── Customer Dashboard, Booking Details & Tracking ── */}
      <Route path="/dashboard" element={<CustomerRouteGuard>
            <CustomerHome />
          </CustomerRouteGuard>}/>
      <Route path="/booking/:id" element={<ProtectedRoute allowedRoles={['CUSTOMER', 'WORKER', 'COMPANY', 'ADMIN', 'SUPER_ADMIN']}>
            <BookingDetailsPage />
          </ProtectedRoute>}/>
      <Route path="/booking/:id/tracking" element={<ProtectedRoute allowedRoles={['CUSTOMER', 'WORKER', 'COMPANY', 'ADMIN', 'SUPER_ADMIN']}>
            <LiveTrackingPage />
          </ProtectedRoute>}/>

      {/* ── Worker Portal ── */}
      <Route path="/worker" element={<ProtectedRoute allowedRoles={['WORKER']} loginPath="/worker/login">
            <WorkerDashboard />
          </ProtectedRoute>}/>
      <Route path="/worker/verification" element={<ProtectedRoute allowedRoles={['WORKER', 'COMPANY']} loginPath="/account/login"><WorkerVerificationPage /></ProtectedRoute>}/>
      <Route path="/onboarding" element={<ProtectedRoute allowedRoles={['WORKER', 'COMPANY']}>
            <WorkerOnboarding />
          </ProtectedRoute>}/>

      {/* ── Support Portal ── */}
      <Route path="/support" element={<ProtectedRoute allowedRoles={['CUSTOMER', 'WORKER', 'COMPANY']}>
            <SupportPortal />
          </ProtectedRoute>}/>

      {/* ── Company Portal ── */}
      <Route path="/company" element={<CompanyRouteGuard><CompanyDashboard /></CompanyRouteGuard>}/>
      <Route path="/company/verification" element={<CompanyRouteGuard isVerificationPage={true}><CompanyVerification /></CompanyRouteGuard>}/>
      <Route path="/company/suspended" element={<CompanySuspended />} />

      <Route path="/admin" element={<ProtectedRoute allowedRoles={['ADMIN', 'SUPER_ADMIN']} loginPath="/login">
            <AdminDashboard />
          </ProtectedRoute>}/>
      <Route path="/bookings" element={<ProtectedRoute allowedRoles={['ADMIN', 'SUPER_ADMIN']} loginPath="/login">
            <AdminDashboard initialSection="bookings" />
          </ProtectedRoute>}/>
      <Route path="/admin/tracking/:id" element={<ProtectedRoute allowedRoles={['ADMIN', 'SUPER_ADMIN']} loginPath="/login"><LiveTrackingPage /></ProtectedRoute>}/>
      <Route path="/admin/worker-verifications" element={<ProtectedRoute allowedRoles={['ADMIN', 'SUPER_ADMIN']} loginPath="/login"><AdminWorkerVerificationsPage /></ProtectedRoute>}/>
      <Route path="/admin/companies/:id/verification" element={<ProtectedRoute allowedRoles={['ADMIN', 'SUPER_ADMIN']} loginPath="/login"><AdminCompanyVerification /></ProtectedRoute>}/>

      {/* ── Catch-all ── */}
      <Route path="*" element={<Navigate to="/" replace/>}/>
      </Routes>
    </Suspense>);
}
export function App() {
    return (<AuthProvider>
      <BrowserRouter future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
        <AppContent />
      </BrowserRouter>
    </AuthProvider>);
}

function AppContent() {
    const navigate = useNavigate();

    useEffect(() => {
        if (!Capacitor.isNativePlatform()) return undefined;
        let mounted = true;
        let backHandler;
        const registerBackHandler = async () => {
            const { App: CapacitorApp } = await import('@capacitor/app');
            if (!mounted) return;
            backHandler = await CapacitorApp.addListener('backButton', ({ canGoBack }) => {
                if (canGoBack) {
                    window.history.back();
                } else if (window.confirm("Do you want to exit the app?")) {
                    CapacitorApp.exitApp();
                }
            });
        };
        registerBackHandler().catch(error => console.error('Failed to install native back button handler', error));

        return () => {
            mounted = false;
            backHandler?.remove();
        };
    }, []);

    return <AppRoutes />;
}
export default App;
