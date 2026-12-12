import React, { useState, useEffect } from 'react';
import BrandLogo from '../components/BrandLogo';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import api from '../utils/api';
import { CheckCircle2, Clock, AlertCircle, RefreshCw, Power, ArrowUpRight, Wallet, MapPin, Navigation, User } from 'lucide-react';
import { UserCategoryBanner } from '../components/UserCategoryBanner';
import WorkerReviewsPanel from '../components/WorkerReviewsPanel';
import Chat from '../components/chat/Chat';
import UserProfileModal from '../components/UserProfileModal';
import ProfileAvatar from '../components/ProfileAvatar';
import { formatInrFromPaise, getBookingAmountBreakdown } from '../utils/formatters';

export const WorkerDashboard = () => {
    const { user, logout } = useAuth();
    const navigate = useNavigate();
    const [isProfileModalOpen, setIsProfileModalOpen] = useState(false);
    const [profile, setProfile] = useState(null);
    const [bookings, setBookings] = useState([]);
    const [wallet, setWallet] = useState(null);
    const [payoutAccounts, setPayoutAccounts] = useState([]);
    const [payouts, setPayouts] = useState([]);
    const [withdrawAmount, setWithdrawAmount] = useState('');
    const [showPayoutAccountForm, setShowPayoutAccountForm] = useState(false);
    const [payoutAccountType, setPayoutAccountType] = useState('BANK_ACCOUNT');
    const [payoutBeneficiary, setPayoutBeneficiary] = useState('');
    const [payoutAccountNumber, setPayoutAccountNumber] = useState('');
    const [payoutIfsc, setPayoutIfsc] = useState('');
    const [payoutBankName, setPayoutBankName] = useState('');
    const [payoutVpa, setPayoutVpa] = useState('');
    const [, setLoading] = useState(false);
    const [error, setError] = useState('');
    const [success, setSuccess] = useState('');
    const [actionLoading, setActionLoading] = useState(null);
    const [chatBooking,setChatBooking]=useState(null);
    const [uploadedDocs, setUploadedDocs] = useState([]);

    useEffect(() => {
        fetchDashboardDetails();
    }, []);

    const fetchDashboardDetails = async () => {
        setLoading(true);
        try {
            const userId = user?.id || user?._id;
            if (userId) {
                try {
                    const resProf = await api.get('/v1/worker/verification');
                    if (resProf.data.success) {
                        setProfile(resProf.data.data.profile);
                        setUploadedDocs(resProf.data.data.uploadedDocuments || []);
                    }
                } catch (pErr) {
                    console.warn('Worker profile draft initialized:', pErr.message);
                    setProfile({ verificationStatus: 'INCOMPLETE_PROFILE' });
                }
            }
            const resBook = await api.get('/v1/bookings/worker');
            if (resBook.data.success) {
                setBookings(resBook.data.bookings || []);
            }
            const resWall = await api.get('/wallet/details');
            if (resWall.data.success) {
                setWallet(resWall.data);
            }
            const [accountsRes, payoutsRes] = await Promise.all([api.get('/workers/payout-accounts'), api.get('/workers/payouts')]);
            setPayoutAccounts(accountsRes.data.data || []);
            setPayouts(payoutsRes.data.data || []);
        } catch (err) {
            console.error('Failed to fetch worker dashboard data:', err.message);
            setError('Failed to fetch dashboard data.');
        } finally {
            setLoading(false);
        }
    };

    const handleToggleOnline = async () => {
        if (!profile) return;
        try {
            const targetState = !profile.isOnline;
            await api.post('/workers/location', {
                latitude: profile.location?.coordinates[1] || 12.9716,
                longitude: profile.location?.coordinates[0] || 77.5946,
            });
            setProfile({ ...profile, isOnline: targetState });
            setSuccess(`Status changed to ${targetState ? 'ONLINE' : 'OFFLINE'}.`);
        } catch (err) {
            setError('Failed to toggle online status.');
        }
    };

    const handleIntentionAction = async (bookingId, actionPath, payload = {}) => {
        setActionLoading(bookingId);
        setError('');
        setSuccess('');
        try {
            const res = await api.post(`/v1/bookings/${bookingId}/${actionPath}`, payload);
            if (res.data.success) {
                setSuccess(res.data.message || `Booking action ${actionPath} completed.`);
                fetchDashboardDetails();
            }
        } catch (err) {
            setError(err.response?.data?.message || `Failed to perform ${actionPath}.`);
        } finally {
            setActionLoading(null);
        }
    };

    const handleWithdrawalRequest = async (e) => {
        e.preventDefault();
        const amountVal = Number(withdrawAmount);
        const amountPaise = Math.round(amountVal * 100);
        const payoutAccount = payoutAccounts.find((account) => account.isDefault && account.status === 'ACTIVE' && account.verificationStatus === 'VERIFIED' && account.validationStatus === 'VALID')
            || payoutAccounts.find((account) => account.status === 'ACTIVE' && account.verificationStatus === 'VERIFIED' && account.validationStatus === 'VALID');
        if (!Number.isFinite(amountVal) || amountVal <= 0 || amountPaise !== amountVal * 100) {
            setError('Please enter a valid amount.');
            return;
        }
        if (!payoutAccount) { setError('Add and verify a payout account before withdrawing.'); return; }
        try {
            setError('');
            const res = await api.post('/workers/payouts', {
                amountPaise,
                payoutAccountId: payoutAccount.id,
                preferredMode: payoutAccount.accountType === 'VPA' ? 'UPI' : 'IMPS',
                currency: 'INR',
            }, { headers: { 'Idempotency-Key': crypto.randomUUID() } });
            if (res.data.success) {
                setSuccess('Withdrawal request filed successfully.');
                setWithdrawAmount('');
                fetchDashboardDetails();
            }
        } catch (err) {
            setError(err.response?.data?.message || 'Withdrawal request failed.');
        }
    };

    const handleCreatePayoutAccount = async (e) => {
        e.preventDefault();
        setError('');
        setSuccess('');
        if (!payoutBeneficiary.trim()) {
            setError('Beneficiary name is required.');
            return;
        }
        if (payoutAccountType === 'BANK_ACCOUNT' && (!payoutAccountNumber.trim() || !payoutIfsc.trim())) {
            setError('Bank account number and IFSC are required.');
            return;
        }
        if (payoutAccountType === 'VPA' && !payoutVpa.trim()) {
            setError('UPI VPA is required.');
            return;
        }
        try {
            const payload = {
                accountType: payoutAccountType,
                displayName: payoutAccountType === 'VPA' ? 'UPI Payout' : 'Bank Payout',
                beneficiaryName: payoutBeneficiary.trim(),
                ...(payoutAccountType === 'BANK_ACCOUNT'
                    ? { accountNumber: payoutAccountNumber.trim(), ifsc: payoutIfsc.trim().toUpperCase(), bankName: payoutBankName.trim() }
                    : { vpa: payoutVpa.trim() }),
            };
            const res = await api.post('/workers/payout-accounts', payload);
            if (res.data.success) {
                setSuccess('Payout account submitted for verification.');
                setShowPayoutAccountForm(false);
                fetchDashboardDetails();
            }
        } catch (err) {
            setError(err.response?.data?.message || 'Failed to add payout account.');
        }
    };

    const isWorkerApproved = profile?.verificationStatus === 'APPROVED';

    return (
        <div className="min-h-screen bg-[#FAF6F0] text-[#1C1917] font-sans">
            {/* Header */}
            <nav className="border-b border-[#E7E0D8] bg-[#FAF6F0]/95 backdrop-blur-md sticky top-0 z-40 px-6 py-4 flex items-center justify-between">
                <div className="flex items-center gap-3">
                    <BrandLogo size="sm" />
                    <span className="bg-[#F0FDF4] text-[#16A34A] text-[10px] font-bold uppercase tracking-wider px-2.5 py-0.5 rounded-full border border-[#86EFAC]">
                        Worker Workspace
                    </span>
                </div>
                <div className="flex items-center gap-4">
                    {profile && (
                        <button
                            onClick={handleToggleOnline}
                            className={`flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold border cursor-pointer transition-all ${profile.isOnline ? 'bg-[#16A34A]/10 border-[#16A34A]/30 text-[#16A34A]' : 'bg-white border-[#E7E0D8] text-[#78716C]'}`}
                        >
                            <Power className="w-3.5 h-3.5"/>
                            {profile.isOnline ? 'ONLINE' : 'OFFLINE'}
                        </button>
                    )}
                    <button
                        onClick={() => setIsProfileModalOpen(true)}
                        className="bg-white hover:bg-[#FEFCE8] text-[#D97706] border border-[#FEF3C7] px-3.5 py-1.5 rounded-xl text-xs font-bold cursor-pointer flex items-center gap-2 shadow-sm"
                    >
                        <ProfileAvatar user={user} size="xs" />
                        <span>Profile & Settings</span>
                    </button>
                    <button onClick={logout} className="bg-white hover:bg-[#FEFCE8] text-[#44403C] border border-[#E7E0D8] px-3.5 py-1.5 rounded-xl text-xs font-semibold cursor-pointer">
                        Sign Out
                    </button>
                </div>
            </nav>

            <UserCategoryBanner />

            {/* Dashboard Container */}
            <div className="max-w-7xl mx-auto px-6 py-8 grid grid-cols-1 lg:grid-cols-3 gap-8">
                <div className="lg:col-span-2 space-y-8">
                    <div className="space-y-1">
                        <h1 className="text-2xl font-black tracking-tight text-[#1C1917]">
                            Hello, {profile?.fullName || user?.name || 'Worker'}!
                        </h1>
                        <p className="text-xs text-[#78716C]">
                            Monitor your onboarding status, manage verified wallet earnings, and complete bookings.
                        </p>
                    </div>

                    {profile && (
                        <div className="p-6 rounded-3xl border border-[#E7E0D8] bg-white flex flex-col gap-6 shadow-sm">
                            <div className="flex flex-col md:flex-row items-start md:items-center gap-4">
                                {profile.verificationStatus === 'APPROVED' ? (
                                    <CheckCircle2 className="w-8 h-8 text-[#16A34A] flex-shrink-0"/>
                                ) : ['PENDING_APPROVAL', 'UNDER_REVIEW'].includes(profile.verificationStatus) ? (
                                    <Clock className="w-8 h-8 text-[#D97706] flex-shrink-0 animate-pulse"/>
                                ) : (
                                    <AlertCircle className="w-8 h-8 text-[#DC2626] flex-shrink-0"/>
                                )}
                                <div className="flex-grow">
                                    <div className="font-extrabold text-[#1C1917] flex items-center gap-2">
                                        Verification Status: 
                                        <span className={`text-xs px-2.5 py-0.5 rounded-full font-bold ${
                                            profile.verificationStatus === 'APPROVED' ? 'bg-[#16A34A]/10 text-[#16A34A]' :
                                            ['PENDING_APPROVAL', 'UNDER_REVIEW'].includes(profile.verificationStatus) ? 'bg-[#D97706]/10 text-[#D97706]' : 'bg-[#DC2626]/10 text-[#DC2626]'
                                        }`}>
                                            {profile.verificationStatus}
                                        </span>
                                    </div>
                                    <div className="text-[#78716C] text-xs mt-1">
                                        {profile.verificationStatus === 'APPROVED' && 'Your profile is approved and active in local customer search listings.'}
                                        {profile.verificationStatus === 'PENDING_APPROVAL' && 'Your documents have been submitted and are pending admin review.'}
                                        {(profile.verificationStatus === 'NOT_SUBMITTED' || profile.verificationStatus === 'INCOMPLETE_PROFILE') && 'Please complete your worker profile and upload required KYC documents to submit for verification.'}
                                        {profile.verificationStatus === 'DRAFT' && 'Your onboarding progress is saved as draft. Click Complete Verification to submit.'}
                                        {profile.verificationStatus === 'CHANGES_REQUIRED' && `Action Required: Admin has requested corrections: ${profile.rejectionReason || 'Please audit uploaded documents.'}`}
                                        {profile.verificationStatus === 'REJECTED' && `Verification Rejected: ${profile.rejectionReason || 'Contact support for details.'}`}
                                        {profile.verificationStatus === 'SUSPENDED' && `Account Suspended: ${profile.suspensionReason || 'Please contact support immediately.'}`}
                                    </div>
                                </div>

                                <div className="text-xs text-[#78716C] min-w-[200px]">
                                    {payoutAccounts.length ? payoutAccounts.map((account) => {
                                        const fullyVerified = account.status === 'ACTIVE' && account.verificationStatus === 'VERIFIED' && account.validationStatus === 'VALID';
                                        return <div key={account.id} className="font-mono text-[10px]">{account.accountType === 'VPA' ? account.vpaMasked : `Account •••• ${account.accountNumberLast4}`} · {fullyVerified ? 'Verified' : account.status !== 'ACTIVE' ? 'Inactive' : account.verificationStatus === 'REJECTED' ? 'Rejected' : 'Verification pending'}</div>;
                                    }) : 'No payout account configured.'}
                                    <div className="mt-1 text-[10px] text-[#A8A29E]">Withdrawal limits are verified by the server.</div>
                                </div>

                                <button data-testid="worker-verification-action" onClick={() => navigate('/worker/verification')} className="btn-primary-gradient text-xs font-bold py-2 px-4 rounded-xl cursor-pointer w-full md:w-auto text-center">
                                    {{NOT_SUBMITTED:'Complete Verification',INCOMPLETE_PROFILE:'Complete Verification',DRAFT:'Continue Verification',PENDING_APPROVAL:'View Submitted Verification',CHANGES_REQUIRED:'Update Documents & Resubmit',APPROVED:'View Verification',REJECTED:'View Rejection Details',SUSPENDED:'View Suspension Details'}[profile.verificationStatus] || 'Complete Verification'}
                                </button>
                            </div>

                            {/* Documents list */}
                            {uploadedDocs.length > 0 && (
                                <div className="pt-4 border-t border-[#E7E0D8]">
                                    <div className="text-[10px] font-extrabold uppercase tracking-wider text-[#78716C] mb-2">Submitted Credentials & Document Status:</div>
                                    <div className="flex flex-wrap gap-3">
                                        {uploadedDocs.map((doc) => (
                                            <div key={doc.id || doc._id} className="bg-[#FAF6F0] border border-[#E7E0D8] rounded-xl px-4 py-2 flex items-center justify-between gap-4 text-xs shadow-sm">
                                                <div className="flex flex-col">
                                                    <span className="font-bold text-[#1C1917]">{doc.documentType}</span>
                                                    <span className="text-[10px] text-[#78716C]">Last 4: •••• {doc.documentNumberLast4}</span>
                                                </div>
                                                <span className={`text-[9px] font-bold px-2 py-0.5 rounded-full border ${
                                                    doc.verificationStatus === 'APPROVED' ? 'bg-[#F0FDF4] border-[#86EFAC] text-[#16A34A]' :
                                                    doc.verificationStatus === 'REJECTED' ? 'bg-[#FEF2F2] border-[#FCA5A5] text-[#DC2626]' :
                                                    'bg-[#FEFCE8] border-[#FEF08A] text-[#EAB308]'
                                                }`}>
                                                    {doc.verificationStatus.replace('_', ' ')}
                                                </span>
                                            </div>
                                        ))}
                                    </div>
                                </div>
                            )}
                        </div>
                    )}

                    {success && (
                        <div className="bg-[#16A34A]/10 border border-[#16A34A]/30 text-[#16A34A] text-sm p-4 rounded-xl">
                            {success}
                        </div>
                    )}

                    {error && (
                        <div className="bg-[#DC2626]/10 border border-[#DC2626]/30 text-[#DC2626] text-sm p-4 rounded-xl">
                            {error}
                        </div>
                    )}

                    <div className="space-y-4">
                        <div className="flex items-center justify-between">
                            <h2 className="text-lg font-bold text-[#1C1917]">Your Assigned Bookings</h2>
                            <button onClick={fetchDashboardDetails} className="text-[#EAB308] hover:underline flex items-center gap-1 text-xs cursor-pointer font-semibold">
                                <RefreshCw className="w-3.5 h-3.5"/> Refresh
                            </button>
                        </div>

                        {bookings.length === 0 ? (
                            <div className="bg-white border border-[#E7E0D8] rounded-3xl p-8 text-center text-[#78716C] text-sm shadow-sm">
                                No active service bookings assigned to you.
                            </div>
                        ) : (
                            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                                {bookings.map((booking) => (
                                    <div key={booking.id} className="bg-white border border-[#E7E0D8] rounded-2xl p-5 flex flex-col justify-between space-y-4 shadow-sm">
                                        <div>
                                            <div className="flex items-center justify-between text-xs mb-3">
                                                <span className="font-mono text-[#78716C] font-semibold">{booking.bookingNumber}</span>
                                                <span className={`px-2 py-0.5 rounded-full text-[9px] font-bold uppercase border ${booking.bookingStatus === 'COMPLETED' ? 'bg-[#16A34A]/10 border-[#16A34A]/20 text-[#16A34A]' : booking.bookingStatus === 'CANCELLED' || booking.bookingStatus === 'REJECTED' ? 'bg-[#DC2626]/10 border-[#DC2626]/20 text-[#DC2626]' : 'bg-[#FEFCE8] border-[#FEF08A] text-[#EAB308]'}`}>
                                                    {booking.bookingStatus}
                                                </span>
                                            </div>

                                            <div className="text-xs space-y-1">
                                                <div className="font-bold text-[#1C1917]">Customer: {booking.customer?.name || 'Customer'}</div>
                                                <div className="text-[#78716C]">Category: {booking.category?.name || 'Service'}</div>
                                                <div className="text-[#78716C] flex items-center gap-1">
                                                    <MapPin className="w-3 h-3 text-[#EAB308] flex-shrink-0"/>
                                                    <span>Address: {booking.serviceAddress}</span>
                                                </div>
                                                <div className="text-[#78716C]">Start: {new Date(booking.scheduledStart).toLocaleString()}</div>
                                                {booking.customerNotes && (
                                                    <div className="text-[11px] text-[#44403C] italic bg-[#FAF6F0] p-2 rounded-lg mt-1">
                                                        Notes: "{booking.customerNotes}"
                                                    </div>
                                                )}
                                                <div className="text-[11px] text-[#44403C] space-y-1 bg-[#FAF6F0] p-2.5 rounded-xl border border-[#E7E0D8] mt-2">
                                                    {(() => {
                                                        const breakdown = getBookingAmountBreakdown(booking);
                                                        return (
                                                    <>
                                                    <div className="flex justify-between"><span>Base service amount:</span><span>₹{formatInrFromPaise(breakdown.baseAmountPaise)}</span></div>
                                                    {breakdown.platformFeePaise > 0 && <div className="flex justify-between"><span>Platform fee:</span><span>+₹{formatInrFromPaise(breakdown.platformFeePaise)}</span></div>}
                                                    {breakdown.taxAmountPaise > 0 && <div className="flex justify-between"><span>GST / tax:</span><span>+₹{formatInrFromPaise(breakdown.taxAmountPaise)}</span></div>}
                                                    {breakdown.discountAmountPaise > 0 && <div className="flex justify-between text-[#16A34A]"><span>Discount:</span><span>-₹{formatInrFromPaise(breakdown.discountAmountPaise)}</span></div>}
                                                    <div className="flex justify-between font-extrabold border-t border-[#E7E0D8] pt-1"><span>Customer payable:</span><span>₹{formatInrFromPaise(breakdown.customerTotalPaise)}</span></div>
                                                    {['CANCELLED', 'REJECTED', 'REFUNDED', 'FAILED'].includes(booking.bookingStatus) ? (
                                                        <div className="flex justify-between font-extrabold text-[#DC2626] text-xs pt-1 border-t border-[#E7E0D8]">
                                                            <span>Worker Payout:</span>
                                                            <span>No earning — {booking.bookingStatus}</span>
                                                        </div>
                                                    ) : (
                                                        <>
                                                            <div className="flex justify-between text-[#DC2626]">
                                                                <span>Platform Commission:</span>
                                                                <span>-₹{formatInrFromPaise(booking.platformCommissionPaise ?? booking.pricingSnapshot?.commissionAmountPaise ?? booking.commissionAmount ?? 0)} ({booking.commissionPercentage || 0}%)</span>
                                                            </div>
                                                            <div className="flex justify-between font-extrabold text-[#EAB308] text-xs pt-1 border-t border-[#E7E0D8]">
                                                                <span>Worker Payout:</span>
                                                                <span>₹{formatInrFromPaise(booking.workerPayoutPaise ?? booking.pricingSnapshot?.workerEarningPaise ?? booking.workerEarning ?? 0)}</span>
                                                            </div>
                                                            <div className="text-[9px] text-[#78716C] italic pt-0.5">
                                                                *Worker payout — released only after verified payment and authorised completion.
                                                            </div>
                                                        </>
                                                    )}
                                                    </>
                                                        );
                                                    })()}
                                                </div>
                                            </div>
                                        </div>

                                        {/* Intention Action Buttons */}
                                        <div className="flex flex-col gap-2 pt-3 border-t border-[#E7E0D8]">
                                            <button
                                                onClick={() => navigate(`/booking/${booking.id}`)}
                                                className="w-full bg-white border border-[#E7E0D8] hover:bg-[#FEFCE8] text-[#44403C] font-bold text-xs py-2 rounded-xl cursor-pointer flex items-center justify-center gap-1"
                                            >
                                                View Booking Details <ArrowUpRight className="w-3.5 h-3.5"/>
                                            </button>
                                            {['ACCEPTED','CONFIRMED','WORKER_EN_ROUTE','STARTED','COMPLETION_REQUESTED','COMPLETED','DISPUTED'].includes(booking.bookingStatus)&&<button onClick={()=>setChatBooking(booking)} className="w-full bg-white border border-[#EAB308] text-[#EAB308] font-bold text-xs py-2 rounded-xl">Chat with customer</button>}
                                            {['PAYMENT_PENDING', 'PAID', 'REQUESTED'].includes(booking.bookingStatus) && (
                                                <div className="space-y-2">
                                                    {booking.paymentStatus !== 'PAID' && booking.paymentMethod !== 'CASH' && (
                                                        <div className="bg-[#FEFCE8] border border-[#FEF08A] text-[#EAB308] text-[10px] p-2 rounded-xl text-center font-bold">
                                                            Customer payment pending. Action disabled.
                                                        </div>
                                                    )}
                                                    {booking.paymentMethod === 'CASH' && (
                                                        <div className="bg-[#FFF7ED] border border-[#FED7AA] text-[#C2410C] text-[10px] p-2 rounded-xl text-center font-bold">
                                                            Pay After Service: Cash or Online / UPI available.
                                                        </div>
                                                    )}
                                                    {booking.paymentStatus === 'PAID' && (
                                                        <div className="bg-[#F0FDF4] border border-[#86EFAC] text-[#16A34A] text-[10px] p-2 rounded-xl text-center font-bold">
                                                            Payment verified. Available for action.
                                                        </div>
                                                    )}
                                                    <div className="flex gap-2">
                                                        <button
                                                            onClick={() => handleIntentionAction(booking.id, 'accept')}
                                                            disabled={!isWorkerApproved || (booking.paymentStatus !== 'PAID' && booking.paymentMethod !== 'CASH') || actionLoading === booking.id}
                                                            className="w-1/2 btn-primary-gradient font-bold text-xs py-2 rounded-xl cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
                                                        >
                                                            Accept Request
                                                        </button>
                                                        <button
                                                            onClick={() => handleIntentionAction(booking.id, 'reject', { reason: 'Schedule conflict' })}
                                                            disabled={!isWorkerApproved || actionLoading === booking.id}
                                                            className="w-1/2 bg-[#DC2626]/10 text-[#DC2626] border border-[#DC2626]/30 font-bold text-xs py-2 rounded-xl cursor-pointer"
                                                        >
                                                            Reject
                                                        </button>
                                                    </div>
                                                </div>
                                            )}

                                            {['ACCEPTED', 'CONFIRMED'].includes(booking.bookingStatus) && (
                                                <div className="flex gap-2">
                                                    <button
                                                        onClick={() => handleIntentionAction(booking.id, 'en-route')}
                                                        disabled={!isWorkerApproved || actionLoading === booking.id}
                                                        className="w-1/2 bg-white border border-[#EAB308] text-[#EAB308] hover:bg-[#FEFCE8] font-bold text-xs py-2 rounded-xl cursor-pointer flex items-center justify-center gap-1"
                                                    >
                                                        <Navigation className="w-3.5 h-3.5"/> En Route
                                                    </button>
                                                    <button
                                                        onClick={() => handleIntentionAction(booking.id, 'start')}
                                                        disabled={!isWorkerApproved || actionLoading === booking.id}
                                                        className="w-1/2 btn-primary-gradient font-bold text-xs py-2 rounded-xl cursor-pointer"
                                                    >
                                                        Start Job
                                                    </button>
                                                </div>
                                            )}

                                            {booking.bookingStatus === 'WORKER_EN_ROUTE' && (
                                                <button
                                                    onClick={() => handleIntentionAction(booking.id, 'start')}
                                                    disabled={!isWorkerApproved || actionLoading === booking.id}
                                                    className="w-full btn-primary-gradient font-bold text-xs py-2 rounded-xl cursor-pointer"
                                                >
                                                    Start Job
                                                </button>
                                            )}

                                            {booking.bookingStatus === 'STARTED' && (
                                                <button
                                                    onClick={() => handleIntentionAction(booking.id, 'request-completion', { notes: 'Job completed by worker' })}
                                                    disabled={!isWorkerApproved || actionLoading === booking.id}
                                                    className="w-full btn-primary-gradient font-bold text-xs py-2 rounded-xl cursor-pointer"
                                                >
                                                    Request Job Completion
                                                </button>
                                            )}

                                            {booking.bookingStatus === 'COMPLETION_REQUESTED' && (
                                                booking.paymentStatus !== 'PAID' ? (
                                                    <div className="flex gap-2">
                                                        {booking.paymentMethod !== 'ONLINE' && (
                                                            <button
                                                                onClick={() => handleIntentionAction(booking.id, 'cash-payment/collect')}
                                                                disabled={!isWorkerApproved || actionLoading === booking.id}
                                                                className="flex-1 btn-primary-gradient font-bold text-xs py-2 rounded-xl cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
                                                            >
                                                                Record Cash Collected
                                                            </button>
                                                        )}
                                                        {booking.paymentMethod !== 'ONLINE' ? (
                                                            <button
                                                                onClick={() => handleIntentionAction(booking.id, 'payment/online')}
                                                                disabled={!isWorkerApproved || actionLoading === booking.id}
                                                                className="flex-1 bg-white border border-[#EAB308] text-[#A16207] font-bold text-xs py-2 rounded-xl cursor-pointer disabled:opacity-50"
                                                            >
                                                                Request Online / UPI
                                                            </button>
                                                        ) : (
                                                            <button
                                                                disabled
                                                                className="flex-1 bg-[#FEFCE8] border border-[#FEF08A] text-[#A16207] font-bold text-xs py-2 rounded-xl opacity-70"
                                                            >
                                                                Waiting for Online / UPI
                                                            </button>
                                                        )}
                                                    </div>
                                                ) : (
                                                    <div className="bg-[#FEFCE8] border border-[#FEF08A] p-2 rounded-xl text-[10px] text-[#EAB308] text-center font-bold">
                                                        Awaiting Customer Confirmation
                                                    </div>
                                                )
                                            )}
                                        </div>
                                    </div>
                                ))}
                            </div>
                        )}
                    </div>
                </div>

                {/* Right Column - Wallet Panel */}
                <div className="space-y-8">
                    {wallet && (
                        <div className="bg-white border border-[#E7E0D8] rounded-3xl p-6 space-y-5 shadow-sm">
                            <div className="flex items-center gap-3">
                                <div className="p-3 bg-[#FEFCE8] rounded-2xl text-[#EAB308] border border-[#FEF08A]">
                                    <Wallet className="w-6 h-6"/>
                                </div>
                                <div>
                                    <h3 className="text-[#78716C] text-xs font-semibold">Available Wallet Balance</h3>
                                    <span className="text-2xl font-black text-[#1C1917]">₹{(wallet.balances.available / 100).toFixed(2)}</span>
                                </div>
                            </div>

                            <div className="grid grid-cols-2 gap-3 pt-3 border-t border-[#E7E0D8]">
                                <div className="bg-[#FAF6F0] border border-[#E7E0D8] rounded-xl p-3">
                                    <span className="block text-[10px] text-[#A8A29E] font-semibold uppercase">Pending Escrow</span>
                                    <span className="text-sm font-bold text-[#D97706]">₹{(wallet.balances.pending / 100).toFixed(2)}</span>
                                </div>
                                <div className="bg-[#FAF6F0] border border-[#E7E0D8] rounded-xl p-3">
                                    <span className="block text-[10px] text-[#A8A29E] font-semibold uppercase">Processing Hold</span>
                                    <span className="text-sm font-bold text-[#EAB308]">₹{(wallet.balances.reserved / 100).toFixed(2)}</span>
                                </div>
                                <div className="bg-[#FAF6F0] border border-[#E7E0D8] rounded-xl p-3">
                                    <span className="block text-[10px] text-[#A8A29E] font-semibold uppercase">Lifetime Earned</span>
                                    <span className="text-sm font-bold text-[#16A34A]">₹{((wallet.balances.totalEarned || 0) / 100).toFixed(2)}</span>
                                </div>
                                <div className="bg-[#FAF6F0] border border-[#E7E0D8] rounded-xl p-3">
                                    <span className="block text-[10px] text-[#A8A29E] font-semibold uppercase">Withdrawn</span>
                                    <span className="text-sm font-bold text-[#2563EB]">₹{((wallet.balances.totalWithdrawn || 0) / 100).toFixed(2)}</span>
                                </div>
                            </div>

                            {!payoutAccounts.length ? (
                                <button type="button" onClick={() => setShowPayoutAccountForm((value) => !value)} className="w-full border border-[#EAB308] text-[#A16207] font-bold text-xs py-2 rounded-xl">
                                    {showPayoutAccountForm ? 'Cancel Payout Account Setup' : 'Add Bank or UPI Payout Account'}
                                </button>
                            ) : (
                                <div className="text-[10px] text-[#78716C]">
                                    Payout account: {payoutAccounts.find((account) => account.isDefault)?.accountType || payoutAccounts[0].accountType} · {payoutAccounts.find((account) => account.isDefault)?.verificationStatus || payoutAccounts[0].verificationStatus}
                                </div>
                            )}

                            {showPayoutAccountForm && (
                                <form onSubmit={handleCreatePayoutAccount} className="space-y-2 pt-3 border-t border-[#E7E0D8]">
                                    <div className="flex gap-2">
                                        <button type="button" onClick={() => setPayoutAccountType('BANK_ACCOUNT')} className={`flex-1 rounded-xl border py-2 text-xs font-bold ${payoutAccountType === 'BANK_ACCOUNT' ? 'border-[#EA580C] bg-[#FFF7ED] text-[#EA580C]' : 'border-[#E7E0D8] text-[#78716C]'}`}>Bank Transfer</button>
                                        <button type="button" onClick={() => setPayoutAccountType('VPA')} className={`flex-1 rounded-xl border py-2 text-xs font-bold ${payoutAccountType === 'VPA' ? 'border-[#EA580C] bg-[#FFF7ED] text-[#EA580C]' : 'border-[#E7E0D8] text-[#78716C]'}`}>UPI</button>
                                    </div>
                                    <input required placeholder="Beneficiary name" value={payoutBeneficiary} onChange={(e) => setPayoutBeneficiary(e.target.value)} className="w-full bg-[#FAF6F0] border border-[#E7E0D8] rounded-xl py-2 px-3 text-xs" />
                                    {payoutAccountType === 'BANK_ACCOUNT' ? (
                                        <>
                                            <input required placeholder="Bank account number" value={payoutAccountNumber} onChange={(e) => setPayoutAccountNumber(e.target.value)} className="w-full bg-[#FAF6F0] border border-[#E7E0D8] rounded-xl py-2 px-3 text-xs" />
                                            <input required placeholder="IFSC" value={payoutIfsc} onChange={(e) => setPayoutIfsc(e.target.value.toUpperCase())} className="w-full bg-[#FAF6F0] border border-[#E7E0D8] rounded-xl py-2 px-3 text-xs" />
                                            <input placeholder="Bank name" value={payoutBankName} onChange={(e) => setPayoutBankName(e.target.value)} className="w-full bg-[#FAF6F0] border border-[#E7E0D8] rounded-xl py-2 px-3 text-xs" />
                                        </>
                                    ) : (
                                        <input required placeholder="UPI ID (name@bank)" value={payoutVpa} onChange={(e) => setPayoutVpa(e.target.value)} className="w-full bg-[#FAF6F0] border border-[#E7E0D8] rounded-xl py-2 px-3 text-xs" />
                                    )}
                                    <button type="submit" className="w-full btn-primary-gradient font-bold text-xs py-2 rounded-xl">Submit Account for Verification</button>
                                </form>
                            )}

                            {wallet.balances.available > 0 && (
                                <form onSubmit={handleWithdrawalRequest} className="space-y-3 pt-3 border-t border-[#E7E0D8]">
                                    <label className="block text-[10px] font-semibold text-[#44403C] uppercase tracking-wider">Request Payout Withdrawal</label>
                                    <div className="flex items-center gap-2">
                                        <input type="number" placeholder="Amount to withdraw" value={withdrawAmount} onChange={(e) => setWithdrawAmount(e.target.value)} className="w-full bg-[#FAF6F0] border border-[#E7E0D8] rounded-xl py-2 px-3 text-[#1C1917] text-xs outline-none"/>
                                        <button type="submit" className="btn-primary-gradient font-bold text-xs py-2 px-4 rounded-xl cursor-pointer flex items-center gap-1">
                                            Withdraw <ArrowUpRight className="w-3.5 h-3.5"/>
                                        </button>
                                    </div>
                                </form>
                            )}
                        </div>
                    )}
                    {payouts.length > 0 && (
                        <div className="bg-white border border-[#E7E0D8] rounded-3xl p-5 shadow-sm">
                            <h3 className="text-sm font-extrabold text-[#1C1917] mb-3">Payout History</h3>
                            <div className="space-y-2">
                                {payouts.map((payout) => (
                                    <div key={payout.id || payout._id} className="flex items-center justify-between border-b border-[#F5F1EB] py-2 last:border-0">
                                        <div>
                                            <div className="text-xs font-bold text-[#1C1917]">{payout.payoutNumber || 'Payout'}</div>
                                            <div className="text-[10px] text-[#78716C]">{payout.status}</div>
                                        </div>
                                        <span className="text-xs font-bold text-[#16A34A]">₹{formatInrFromPaise(payout.amountPaise ?? payout.amount ?? 0)}</span>
                                    </div>
                                ))}
                            </div>
                        </div>
                    )}
                    <WorkerReviewsPanel />
                </div>
            </div>
            {chatBooking && (
                <div className="fixed inset-0 z-50 bg-black/30 flex items-center justify-center p-4">
                    <div className="w-full max-w-xl h-[70vh]">
                        <Chat
                            bookingId={chatBooking.id}
                            worker={chatBooking.customer}
                            participantName={chatBooking.customer?.name || 'Customer'}
                            onClose={() => setChatBooking(null)}
                        />
                    </div>
                </div>
            )}
            <UserProfileModal isOpen={isProfileModalOpen} onClose={() => setIsProfileModalOpen(false)} />
        </div>
    );
};

export default WorkerDashboard;
