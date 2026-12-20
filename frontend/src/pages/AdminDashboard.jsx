import React, { lazy, Suspense, useState, useEffect } from 'react';
import BrandLogo from '../components/BrandLogo';
import api from '../utils/api';
import { useAuth } from '../context/AuthContext';
import { ShieldCheck, UserCheck, Settings, BarChart3, ListFilter, Users, ShoppingBag, DollarSign, ZoomIn, ZoomOut, RotateCw, Check, X, ShieldAlert, ArrowUpRight, Clock, FileText, Building2, Trash2, User } from 'lucide-react';
import { UserCategoryBanner } from '../components/UserCategoryBanner';
import ProfileAvatar from '../components/ProfileAvatar';
import { Calendar, Radio as RadioIcon } from 'lucide-react';
import { PAYOUT_STATUS_FILTERS, filterPayoutsByStatus, getPayoutStatusCounts } from '../utils/payoutStatusFilters.mjs';

const AdminAnalyticsChart = lazy(() => import('../components/AdminAnalyticsChart'));
const AdminReviewsPanel = lazy(() => import('../components/AdminReviewsPanel'));
const AdminSupportPanel = lazy(() => import('../components/AdminSupportPanel'));
const AdminChatModerationPanel = lazy(() => import('../components/AdminChatModerationPanel'));
const AdminBookingsPanel = lazy(() => import('../components/AdminBookingsPanel'));
const AdminLiveTrackingPanel = lazy(() => import('../components/AdminLiveTrackingPanel'));
const AdminCompanies = lazy(() => import('./AdminCompanies'));
const UserProfileModal = lazy(() => import('../components/UserProfileModal'));

const AdminSectionFallback = () => (
    <div className="min-h-48 rounded-2xl border border-[#E7E0D8] bg-white p-6 animate-pulse" aria-busy="true">
        <div className="h-5 w-48 rounded bg-[#FAF6F0]" />
        <div className="mt-5 h-24 rounded-xl bg-[#FAF6F0]" />
    </div>
);

export const AdminDashboard = ({ initialSection = 'analytics' }) => {
    const { user, logout } = useAuth();
    const [isProfileModalOpen, setIsProfileModalOpen] = useState(false);
    const [activeSection, setActiveSection] = useState(initialSection);
    const [loading, setLoading] = useState(false);
    const [sectionDataLoading, setSectionDataLoading] = useState(false);
    const [error, setError] = useState('');
    const [success, setSuccess] = useState('');

    const [metrics, setMetrics] = useState(null);
    const [pendingWorkers, setPendingWorkers] = useState([]);
    const [categories, setCategories] = useState([]);
    const [subcategories, setSubcategories] = useState([]);
    const [commissionRules, setCommissionRules] = useState([]);
    const [auditLogs, setAuditLogs] = useState([]);
    const [payoutRequests, setPayoutRequests] = useState([]);
    const [payoutAccounts, setPayoutAccounts] = useState([]);

    // User management state
    const [managedUsers, setManagedUsers] = useState([]);
    const [userMgmtFilter, setUserMgmtFilter] = useState('ALL');
    const [userActionLoading, setUserActionLoading] = useState(null);
    const [userDeleteConfirm, setUserDeleteConfirm] = useState(null); // { id, name }
    const [editingRateUserId, setEditingRateUserId] = useState(null);
    const [rateInput, setRateInput] = useState('');
    const [savingRate, setSavingRate] = useState(false);

    const handleSaveHourlyRate = async (workerId) => {
        const parsed = Number(rateInput);
        if (!Number.isFinite(parsed) || parsed <= 0) {
            setError('Hourly rate must be a positive number.');
            return;
        }
        setSavingRate(true);
        setError('');
        setSuccess('');
        try {
            const res = await api.patch(`/admin/workers/${workerId}/hourly-rate`, {
                hourlyRateRupees: parsed,
            });
            setSuccess(res.data?.message || 'Worker hourly rate updated successfully.');
            setEditingRateUserId(null);
            setRateInput('');
            await fetchUsersList();
        } catch (err) {
            setError(err.response?.data?.message || 'Failed to update worker hourly rate.');
        } finally {
            setSavingRate(false);
        }
    };

    // Category delete modal
    const [deleteModal, setDeleteModal] = useState({ open: false, id: null, name: '' });
    const [deletingCategory, setDeletingCategory] = useState(false);
    const [toast, setToast] = useState({ show: false, message: '', type: 'success' });

    const [catName, setCatName] = useState('');
    const [catDesc, setCatDesc] = useState('');
    const [catIcon] = useState('Zap');
    const [catCommission, setCatCommission] = useState(25);
    const [catPrice, setCatPrice] = useState(499);
    const [catDuration, setCatDuration] = useState(2);
    const [catStatus, setCatStatus] = useState('ACTIVE');
    const [subcategoryName, setSubcategoryName] = useState('');
    const [subcategoryDescription, setSubcategoryDescription] = useState('');
    const [subcategoryCategoryId, setSubcategoryCategoryId] = useState('');
    const [subcategoryBasePrice, setSubcategoryBasePrice] = useState('0');
    const [subcategoryPricingType, setSubcategoryPricingType] = useState('HOURLY');
    const [subcategoryMinDuration, setSubcategoryMinDuration] = useState('1');
    const [editingSubcategoryId, setEditingSubcategoryId] = useState('');
    const [managedCategoryId, setManagedCategoryId] = useState('');

    const [ruleScope, setRuleScope] = useState('GLOBAL');
    const [ruleName, setRuleName] = useState('');
    const [rulePercent, setRulePercent] = useState(25);
    const [rulePriority, setRulePriority] = useState(4);
    const [ruleCatId, setRuleCatId] = useState('');
    const [ruleWorkerId, setRuleWorkerId] = useState('');
    const [ruleMinCapRupees, setRuleMinCapRupees] = useState(0);
    const [ruleMaxCapRupees, setRuleMaxCapRupees] = useState('');
    const [editingCommissionRule, setEditingCommissionRule] = useState(null);
    const [removeCommissionRule, setRemoveCommissionRule] = useState(null);

    const [previewModalOpen, setPreviewModalOpen] = useState(false);
    const [previewCustomRupees, setPreviewCustomRupees] = useState(1000);
    const [previewResults, setPreviewResults] = useState([]);
    const [conflictWarning, setConflictWarning] = useState('');

    const [selectedReview, setSelectedReview] = useState(null);
    const [decryptedNumber, setDecryptedNumber] = useState('');
    const [reviewReason, setReviewReason] = useState('');
    const [zoomScale, setZoomScale] = useState(1);
    const [rotateDeg, setRotateDeg] = useState(0);

    const [ledgerAccounts, setLedgerAccounts] = useState([]);
    const [ledgerTransactions, setLedgerTransactions] = useState([]);
    const [payoutActionModal, setPayoutActionModal] = useState(null);
    const [payoutReason, setPayoutReason] = useState('');
    const [payoutTransferRef, setPayoutTransferRef] = useState('');
    const [payoutConfirmChecked, setPayoutConfirmChecked] = useState(false);
    const [payoutAccountActionModal, setPayoutAccountActionModal] = useState(null);
    const [payoutAccountReason, setPayoutAccountReason] = useState('');
    const [payoutStatusFilter, setPayoutStatusFilter] = useState('PENDING');

    const fetchAnalytics = async () => {
        const res = await api.get('/admin/analytics');
        if (res.data.success) setMetrics(res.data.metrics);
    };

    const [queueFilter, setQueueFilter] = useState('PENDING_APPROVAL');
    const [activePreviewDoc, setActivePreviewDoc] = useState(null);
    const [previewSide, setPreviewSide] = useState('front');
    const [documentPreviewUrl, setDocumentPreviewUrl] = useState('');
    const [documentPreviewMime, setDocumentPreviewMime] = useState('');
    const [documentPreviewLoading, setDocumentPreviewLoading] = useState(false);
    const [documentPreviewError, setDocumentPreviewError] = useState('');
    const [reviewReasonCode, setReviewReasonCode] = useState('INVALID_DOCUMENT');

    useEffect(() => {
        let objectUrl = '';
        let cancelled = false;
        const loadPreview = async () => {
            setDocumentPreviewUrl('');
            setDocumentPreviewMime('');
            setDocumentPreviewError('');
            setDocumentPreviewLoading(false);
            setZoomScale(1);
            setRotateDeg(0);
            if (!activePreviewDoc?._id) return;
            if (user?.role !== 'ADMIN') {
                setDocumentPreviewError('Private document previews are restricted to Admins.');
                return;
            }
            setDocumentPreviewLoading(true);
            try {
                const response = await api.get(`/v1/admin/worker-verifications/documents/${activePreviewDoc._id}/access?side=${previewSide}`, { responseType: 'blob' });
                if (cancelled) return;
                const mime = response.headers['content-type'] || activePreviewDoc.fileMimeType || response.data.type;
                objectUrl = URL.createObjectURL(new Blob([response.data], { type: mime }));
                setDocumentPreviewMime(mime);
                setDocumentPreviewUrl(objectUrl);
            } catch (err) {
                let errorPayload = err.response?.data;
                if (errorPayload instanceof Blob) {
                    try {
                        errorPayload = JSON.parse(await errorPayload.text());
                    } catch {
                        errorPayload = null;
                    }
                }
                const errorCode = errorPayload?.errorCode;
                const message = errorCode === 'DOCUMENT_FILE_MISSING'
                    ? 'Document file is missing from private storage.'
                    : errorCode === 'DOCUMENT_NOT_FOUND'
                        ? 'The document record was not found.'
                        : errorCode === 'DOCUMENT_FILE_REFERENCE_INVALID'
                            ? 'The document has an invalid private storage reference.'
                            : err.response?.status === 401
                                ? 'Your session expired. Sign in again to view this document.'
                                : 'Unable to load the protected document preview.';
                if (!cancelled) setDocumentPreviewError(message);
            } finally {
                if (!cancelled) setDocumentPreviewLoading(false);
            }
        };
        loadPreview();
        return () => {
            cancelled = true;
            if (objectUrl) URL.revokeObjectURL(objectUrl);
        };
    }, [activePreviewDoc?._id, activePreviewDoc?.fileMimeType, previewSide, user?.role]);

    const selectPreviewDocument = (document) => {
        setActivePreviewDoc(document);
        setPreviewSide(document.hasFront ? 'front' : 'back');
    };

    const fetchVerificationQueue = async (status = queueFilter) => {
        try {
            const res = await api.get(`/v1/admin/worker-verifications?status=${status}&limit=50`);
            if (res.data.success) {
                setPendingWorkers(res.data.data || []);
            }
        } catch (err) {
            console.error('Failed to fetch verification queue', err);
            setError(err.response?.data?.message || 'Failed to load the verification queue.');
        }
    };

    const fetchCategoriesList = async () => {
        const [categoryResponse, subcategoryResponse] = await Promise.all([
            api.get('/admin/categories/all'),
            api.get('/admin/subcategories'),
        ]);
        if (categoryResponse.data.success) setCategories(categoryResponse.data.categories || []);
        if (subcategoryResponse.data.success) setSubcategories(subcategoryResponse.data.subcategories || []);
    };

    const fetchCommissionRulesList = async () => {
        const res = await api.get('/v1/pricing/admin/commission-rules');
        if (res.data.success) setCommissionRules(res.data.rules || res.data.data || []);
    };

    const fetchLedgerData = async () => {
        try {
            const resAcc = await api.get('/admin/ledger/accounts');
            if (resAcc.data.success) {
                setLedgerAccounts(resAcc.data.accounts || []);
            }
            const resTx = await api.get('/admin/ledger/transactions');
            if (resTx.data.success) {
                setLedgerTransactions(resTx.data.transactions || []);
            }
        } catch (err) {
            console.error(err);
            setError(err.response?.data?.message || 'Failed to load ledger data.');
        }
    };

    useEffect(() => {
        let active = true;
        const needsDashboardData = ['analytics', 'queue', 'categories', 'commissions', 'ledger', 'payouts', 'users-mgmt'].includes(activeSection);
        if (!needsDashboardData) {
            setSectionDataLoading(false);
            return undefined;
        }

        setSectionDataLoading(true);
        const loadSection = async () => {
            setError('');
            try {
                if (activeSection === 'analytics') await fetchAnalytics();
                else if (activeSection === 'queue') await fetchVerificationQueue();
                else if (activeSection === 'categories') await fetchCategoriesList();
                else if (activeSection === 'commissions') await fetchCommissionRulesList();
                else if (activeSection === 'ledger') await fetchLedgerData();
                else if (activeSection === 'payouts') await fetchPayoutsList();
                else if (activeSection === 'users-mgmt') await fetchUsersList();
            } catch (err) {
                setError(err.response?.data?.message || 'Failed to load dashboard data.');
            } finally {
                if (active) setSectionDataLoading(false);
            }
        };
        loadSection();
        return () => { active = false; };
    }, [activeSection]);

    useEffect(() => {
        if (activeSection === 'queue') return undefined;
        const timeoutId = window.setTimeout(() => fetchVerificationQueue(), 1000);
        return () => window.clearTimeout(timeoutId);
    }, [activeSection]);


    const fetchUsersList = async () => {
        try {
            const res = await api.get('/admin/users');
            if (res.data.success) {
                setManagedUsers(res.data.users || []);
            }
        } catch (err) {
            console.error('fetchUsersList error:', err);
            setError(err.response?.data?.message || 'Failed to load users.');
        }
    };

    const fetchPayoutsList = async () => {
        try {
            const [payoutRes, accountRes] = await Promise.all([
                api.get('/admin/payouts'),
                api.get('/admin/payout-accounts'),
            ]);
            if (payoutRes.data.success) setPayoutRequests(payoutRes.data.data || payoutRes.data.requests || []);
            if (accountRes.data.success) setPayoutAccounts(accountRes.data.data || []);
        } catch (err) {
            console.error(err);
            setError(err.response?.data?.message || 'Failed to load payout requests.');
        }
    };

    const handleCreateCategory = async (e) => {
        e.preventDefault();
        if (!catName || !catDesc) return;
        try {
            const res = await api.post('/admin/categories', {
                name: catName,
                description: catDesc,
                icon: catIcon,
                defaultCommission: Number(catCommission),
                price: Number(catPrice),
                durationHours: Number(catDuration),
                status: catStatus,
            });
            if (res.data.success) {
                setSuccess('Service Category created successfully.');
                setCatName('');
                setCatDesc('');
                setCatPrice(499);
                setCatDuration(2);
                setCatStatus('ACTIVE');
                fetchCategoriesList();
            }
        } catch (err) {
            setError('Failed to create category.');
        }
    };

    const handleToggleCategoryStatus = async (catId, newStatus) => {
        try {
            const res = await api.patch(`/admin/categories/${catId}/status`, { status: newStatus });
            if (res.data.success) {
                showToast(`Category status set to ${newStatus}.`, 'success');
                fetchCategoriesList();
            }
        } catch (err) {
            showToast(err.response?.data?.message || 'Failed to update status.', 'error');
        }
    };

    const resetSubcategoryForm = () => {
        setSubcategoryName('');
        setSubcategoryDescription('');
        setSubcategoryCategoryId('');
        setSubcategoryBasePrice('0');
        setSubcategoryPricingType('HOURLY');
        setSubcategoryMinDuration('1');
        setEditingSubcategoryId('');
    };

    const openSubcategoryManager = (categoryId) => {
        resetSubcategoryForm();
        setManagedCategoryId(categoryId);
        setSubcategoryCategoryId(categoryId);
    };

    const closeSubcategoryManager = () => {
        setManagedCategoryId('');
        resetSubcategoryForm();
    };

    const handleSaveSubcategory = async (e) => {
        e.preventDefault();
        if (!subcategoryCategoryId || !subcategoryName.trim()) return;
        const payload = {
            categoryId: subcategoryCategoryId,
            name: subcategoryName.trim(),
            description: subcategoryDescription.trim(),
            basePrice: Number(subcategoryBasePrice) || 0,
            pricingType: subcategoryPricingType || 'HOURLY',
            minimumDuration: Math.max(1, Number(subcategoryMinDuration) || 1),
        };
        try {
            const response = editingSubcategoryId
                ? await api.patch(`/admin/subcategories/${editingSubcategoryId}`, payload)
                : await api.post('/admin/subcategories', payload);
            if (response.data.success) {
                showToast(editingSubcategoryId ? 'Subcategory updated.' : 'Subcategory created.', 'success');
                resetSubcategoryForm();
                setSubcategoryCategoryId(managedCategoryId);
                await fetchCategoriesList();
            }
        } catch (err) {
            showToast(err.response?.data?.message || 'Failed to save subcategory.', 'error');
        }
    };

    const handleEditSubcategory = (subcategory) => {
        setEditingSubcategoryId(subcategory._id);
        setSubcategoryName(subcategory.name || '');
        setSubcategoryDescription(subcategory.description || '');
        setSubcategoryCategoryId(subcategory.categoryId?._id || subcategory.categoryId || '');
        setSubcategoryBasePrice(String(subcategory.basePrice ?? 0));
        setSubcategoryPricingType(subcategory.pricingType || 'HOURLY');
        setSubcategoryMinDuration(String(subcategory.minimumDuration ?? 1));
    };

    const handleToggleSubcategoryStatus = async (subcategoryId, status) => {
        try {
            const response = await api.patch(`/admin/subcategories/${subcategoryId}/status`, { status });
            if (response.data.success) {
                showToast(`Subcategory ${status.toLowerCase()}.`, 'success');
                await fetchCategoriesList();
            }
        } catch (err) {
            showToast(err.response?.data?.message || 'Failed to update subcategory status.', 'error');
        }
    };

    const handleArchiveSubcategory = async (subcategory) => {
        if (!window.confirm(`Archive "${subcategory.name}"? Existing bookings will retain their saved service details.`)) return;
        try {
            const response = await api.patch(`/admin/subcategories/${subcategory._id}/archive`);
            if (response.data.success) {
                if (editingSubcategoryId === subcategory._id) resetSubcategoryForm();
                showToast('Subcategory archived.', 'success');
                await fetchCategoriesList();
            }
        } catch (err) {
            showToast(err.response?.data?.message || 'Failed to archive subcategory.', 'error');
        }
    };

    const showToast = (message, type = 'success') => {
        setToast({ show: true, message, type });
        setTimeout(() => setToast({ show: false, message: '', type: 'success' }), 3500);
    };

    const handleDeleteCategory = async () => {
        if (deletingCategory) return;
        setDeletingCategory(true);
        try {
            const res = await api.delete(`/admin/categories/${deleteModal.id}`);
            if (res.data.success) {
                setDeleteModal({ open: false, id: null, name: '' });
                setCategories(prev => prev.filter(c => c._id !== deleteModal.id));
                showToast('Service category removed successfully.', 'success');
            }
        } catch (err) {
            setDeleteModal({ open: false, id: null, name: '' });
            showToast(err.response?.data?.message || 'Failed to remove category.', 'error');
        } finally {
            setDeletingCategory(false);
        }
    };

    const openEditCommissionRule = (rule) => {
        setEditingCommissionRule({
            ...rule,
            percentage: Number(((rule.percentageBps || 0) / 100).toFixed(2)),
            minimumCommissionRupees: (rule.minimumCommissionPaise || 0) / 100,
            maximumCommissionRupees: rule.maximumCommissionPaise ? rule.maximumCommissionPaise / 100 : '',
        });
    };

    const handleUpdateCommissionRule = async (e) => {
        e.preventDefault();
        if (!editingCommissionRule) return;
        try {
            const res = await api.patch(`/v1/pricing/admin/commission-rules/${editingCommissionRule._id}`, {
                name: editingCommissionRule.name,
                description: editingCommissionRule.description,
                percentageBps: Math.round(Number(editingCommissionRule.percentage) * 100),
                minimumCommissionPaise: Number(editingCommissionRule.minimumCommissionRupees || 0) * 100,
                maximumCommissionPaise: editingCommissionRule.maximumCommissionRupees
                    ? Number(editingCommissionRule.maximumCommissionRupees) * 100
                    : null,
            });
            if (res.data.success) {
                setSuccess('Commission rule updated.');
                setEditingCommissionRule(null);
                await fetchCommissionRulesList();
            }
        } catch (err) {
            setError(err.response?.data?.message || 'Failed to update commission rule.');
        }
    };

    const handleDeactivateCommissionRule = async () => {
        if (!removeCommissionRule) return;
        try {
            const res = await api.delete(`/v1/pricing/admin/commission-rules/${removeCommissionRule._id}`);
            if (res.data.success) {
                setSuccess('Commission rule deactivated.');
                setRemoveCommissionRule(null);
                await fetchCommissionRulesList();
            }
        } catch (err) {
            setRemoveCommissionRule(null);
            setError(err.response?.data?.message || 'Failed to deactivate commission rule.');
        }
    };

    const handleCreateCommissionRule = async (e) => {
        e.preventDefault();
        setConflictWarning('');
        setError('');
        setSuccess('');

        // Client-side guard: category scope needs a selected category
        if (ruleScope === 'CATEGORY' && !ruleCatId) {
            setError('Please select a target category for a CATEGORY-scoped rule.');
            return;
        }
        if (ruleScope === 'WORKER' && !ruleWorkerId) {
            setError('Please enter a Worker ID for a WORKER-scoped rule.');
            return;
        }

        try {
            const res = await api.post('/v1/pricing/admin/commission-rules', {
                name: ruleName,
                scope: ruleScope,
                serviceCategoryId: ruleScope === 'CATEGORY' ? ruleCatId : undefined,
                workerId: ruleScope === 'WORKER' ? ruleWorkerId : undefined,
                percentageBps: Math.round(Number(rulePercent) * 100),
                minimumCommissionPaise: Number(ruleMinCapRupees) * 100,
                maximumCommissionPaise: ruleMaxCapRupees ? Number(ruleMaxCapRupees) * 100 : undefined,
                priority: Number(rulePriority),
                effectiveFrom: new Date().toISOString(),
            });

            if (res.data.success) {
                setSuccess('Commission rule override configured.');
                setRuleName('');
                setRuleMinCapRupees(0);
                setRuleMaxCapRupees('');
                fetchCommissionRulesList();
            }
        } catch (err) {
            if (err.response?.status === 409) {
                setConflictWarning(
                    (err.response.data.message || 'Conflicting active commission rule exists.') +
                    ' Try a different priority number or adjust the scope.'
                );
            } else {
                setError(err.response?.data?.message || 'Failed to create commission override.');
            }
        }
    };

    const handleRunLivePreview = async (sampleAmounts = [100, 500, 1000, 2500, previewCustomRupees]) => {
        try {
            const res = await api.post('/v1/pricing/admin/commission-rules/preview', {
                percentageBps: Math.round(Number(rulePercent) * 100),
                fixedAmountPaise: 0,
                minimumCommissionPaise: Number(ruleMinCapRupees) * 100,
                maximumCommissionPaise: ruleMaxCapRupees ? Number(ruleMaxCapRupees) * 100 : undefined,
                sampleAmountsRupees: sampleAmounts,
            });
            if (res.data.success) {
                setPreviewResults(res.data.previews);
                setPreviewModalOpen(true);
            }
        } catch (err) {
            setError('Failed to generate live preview.');
        }
    };

    const handleViewDecryptedDoc = async (docId) => {
        try {
            const res = await api.get(`/admin/documents/view/${docId}`);
            if (res.data.success) {
                setDecryptedNumber(res.data.documentNumber);
            }
        } catch (err) {
            setError('Failed to decrypt document identifier.');
        }
    };

    const handleDocVerifyAction = async (submissionId, documentId, action) => {
        setLoading(true);
        setError('');
        setSuccess('');
        try {
            let res;
            if (action === 'APPROVE') {
                res = await api.post(`/v1/admin/worker-verifications/${submissionId}/documents/${documentId}/approve`);
            } else if (action === 'REQUEST_CHANGES') {
                res = await api.post(`/v1/admin/worker-verifications/${submissionId}/documents/${documentId}/request-changes`, {
                    reasonCode: reviewReasonCode,
                    comment: reviewReason
                });
            } else {
                res = await api.post(`/v1/admin/worker-verifications/${submissionId}/documents/${documentId}/reject`, {
                    reasonCode: reviewReasonCode,
                    comment: reviewReason
                });
            }
            if (res.data.success) {
                setSuccess(`Document action ${action.toLowerCase()} complete.`);
                setReviewReason('');
                // Refresh detail view
                const detailRes = await api.get(`/v1/admin/worker-verifications/${submissionId}`);
                setSelectedReview({
                    ...detailRes.data.data.submission,
                    workerVerification: detailRes.data.data.workerVerification,
                });
                fetchVerificationQueue();
            }
        } catch (err) {
            setError(err.response?.data?.message || 'Failed to update document status.');
        } finally {
            setLoading(false);
        }
    };

    const handleFinalVerifyAction = async (submissionId, action) => {
        if (action !== 'APPROVE' && !reviewReason.trim()) {
            setError('A decision comment is mandatory.');
            return;
        }
        setLoading(true);
        setError('');
        setSuccess('');
        try {
            let res;
            if (action === 'APPROVE') {
                res = await api.post(`/v1/admin/worker-verifications/${submissionId}/approve`);
            } else if (action === 'REQUEST_CHANGES') {
                res = await api.post(`/v1/admin/worker-verifications/${submissionId}/request-changes`, {
                    reasonCode: reviewReasonCode,
                    comment: reviewReason
                });
            } else {
                res = await api.post(`/v1/admin/worker-verifications/${submissionId}/reject`, {
                    reasonCode: reviewReasonCode,
                    comment: reviewReason
                });
            }
            if (res.data.success) {
                setSuccess(`Worker verification ${action.toLowerCase()} complete.`);
                setSelectedReview(null);
                setActivePreviewDoc(null);
                setReviewReason('');
                setDecryptedNumber('');
                fetchVerificationQueue();
                fetchAnalytics();
                fetchAuditLogsList();
            }
        } catch (err) {
            setError(err.response?.data?.message || 'Failed to complete final verification action.');
        } finally {
            setLoading(false);
        }
    };

    const handleSuspendRestoreWorker = async (workerId, action) => {
        if (action === 'SUSPEND' && !reviewReason) {
            setError('A suspension reason is mandatory.');
            return;
        }
        setLoading(true);
        setError('');
        setSuccess('');
        try {
            let res;
            if (action === 'SUSPEND') {
                res = await api.post(`/v1/admin/workers/${workerId}/suspend`, { reason: reviewReason });
            } else {
                res = await api.post(`/v1/admin/workers/${workerId}/restore`);
            }
            if (res.data.success) {
                setSuccess(`Worker ${action.toLowerCase()}ed successfully.`);
                setSelectedReview(null);
                setReviewReason('');
                fetchVerificationQueue();
                fetchAnalytics();
            }
        } catch (err) {
            setError(err.response?.data?.message || 'Failed to perform suspend/restore action.');
        } finally {
            setLoading(false);
        }
    };

    const handleVerifyAction = async (workerId, action) => {
        // Fallback backward compatibility
        return handleFinalVerifyAction(selectedReview?._id, action);
    };

    const handleProcessPayoutAccount = async (accountId, action) => {
        try {
            const body = action === 'reject' ? { reason: payoutAccountReason.trim() } : {};
            const res = await api.post(`/admin/payout-accounts/${accountId}/${action}`, body);
            if (res.data.success) {
                setSuccess(`Payout account ${action === 'approve' ? 'approved' : 'rejected'} successfully.`);
                setPayoutAccountActionModal(null);
                setPayoutAccountReason('');
                fetchPayoutsList();
            }
        } catch (err) {
            setError(err.response?.data?.message || 'Failed to process payout account.');
        }
    };

    const handleProcessPayout = async (txnId, action) => {
        try {
            let body = {};
            if (action === 'reject') body = { reason: payoutReason.trim() };
            if (action === 'mark-paid') {
                const ref = payoutTransferRef.trim();
                body = { paymentMethod: 'MANUAL', ...(ref ? { transferReference: ref, utr: ref } : {}) };
            }
            if (action === 'confirm-payment') {
                const ref = payoutTransferRef.trim();
                body = { transferReference: ref, utr: ref, confirmed: payoutConfirmChecked };
            }
            const res = await api.post(`/admin/payouts/${txnId}/${action}`, body);
            if (res.data.success) {
                setSuccess(`Payout action completed: ${action}.`);
                setPayoutActionModal(null);
                setPayoutReason('');
                setPayoutTransferRef('');
                setPayoutConfirmChecked(false);
                fetchPayoutsList();
                fetchAnalytics();
            }
        } catch (err) {
            setError(err.response?.data?.message || 'Failed to process payout.');
        }
    };

    const groupedReviewDocuments = (selectedReview?.documentIds || []).reduce((groups, document) => {
        const documentType = document.documentType || 'OTHER';
        if (!groups[documentType]) groups[documentType] = [];
        groups[documentType].push(document);
        return groups;
    }, {});

    return (
        <div className="min-h-screen bg-[#FAF6F0] text-[#1C1917] flex flex-col lg:flex-row font-sans">
            {/* Sidebar Navigation */}
            <aside className="w-full lg:w-64 border-r border-[#E7E0D8] bg-white px-6 py-6 flex flex-col justify-between shrink-0 shadow-sm">
                <div className="space-y-6">
                    <div className="flex items-center gap-3">
                        <BrandLogo size="sm" />
                        <span className="bg-[#FEF2F2] text-[#DC2626] text-[8px] font-extrabold uppercase px-1.5 py-0.5 rounded border border-[#FCA5A5]">
                            Admin
                        </span>
                    </div>

                    <nav className="space-y-1.5">
                        <button onClick={() => { setActiveSection('analytics'); setError(''); setSuccess(''); }} className={`w-full flex items-center gap-3 px-4 py-2.5 rounded-xl text-xs font-semibold cursor-pointer transition-colors ${activeSection === 'analytics' ? 'bg-[#EAB308] text-white shadow-sm' : 'text-[#78716C] hover:bg-[#FEFCE8] hover:text-[#1C1917]'}`}>
                            <BarChart3 className="w-4 h-4"/>
                            Platform Analytics
                        </button>
                        <button onClick={() => { setActiveSection('bookings'); setError(''); setSuccess(''); }} className={`w-full flex items-center gap-3 px-4 py-2.5 rounded-xl text-xs font-semibold cursor-pointer transition-colors ${activeSection === 'bookings' ? 'bg-[#EAB308] text-white shadow-sm' : 'text-[#78716C] hover:bg-[#FEFCE8] hover:text-[#1C1917]'}`}>
                            <Calendar className="w-4 h-4"/>
                            All Bookings
                        </button>
                        <button onClick={() => { setActiveSection('live-tracking'); setError(''); setSuccess(''); }} className={`w-full flex items-center gap-3 px-4 py-2.5 rounded-xl text-xs font-semibold cursor-pointer transition-colors ${activeSection === 'live-tracking' ? 'bg-[#EAB308] text-white shadow-sm' : 'text-[#78716C] hover:bg-[#FEFCE8] hover:text-[#1C1917]'}`}>
                            <RadioIcon className="w-4 h-4 text-[#F97316]"/>
                            Live Field Tracking
                        </button>
                        <button onClick={() => { setActiveSection('queue'); setError(''); setSuccess(''); }} className={`w-full flex items-center justify-between px-4 py-2.5 rounded-xl text-xs font-semibold cursor-pointer transition-colors ${activeSection === 'queue' ? 'bg-[#EAB308] text-white shadow-sm' : 'text-[#78716C] hover:bg-[#FEFCE8] hover:text-[#1C1917]'}`}>
                            <div className="flex items-center gap-3">
                                <UserCheck className="w-4 h-4"/>
                                Verification Queue
                            </div>
                            {pendingWorkers.length > 0 && (
                                <span className="bg-[#DC2626]/10 text-[#DC2626] text-[9px] font-bold px-1.5 py-0.5 rounded border border-[#DC2626]/20">
                                    {pendingWorkers.length}
                                </span>
                            )}
                        </button>
                        <button onClick={() => { setActiveSection('categories'); setError(''); setSuccess(''); }} className={`w-full flex items-center gap-3 px-4 py-2.5 rounded-xl text-xs font-semibold cursor-pointer transition-colors ${activeSection === 'categories' ? 'bg-[#EAB308] text-white shadow-sm' : 'text-[#78716C] hover:bg-[#FEFCE8] hover:text-[#1C1917]'}`}>
                            <Settings className="w-4 h-4"/>
                            Service Categories
                        </button>
                        <button onClick={() => { setActiveSection('commissions'); setError(''); setSuccess(''); }} className={`w-full flex items-center gap-3 px-4 py-2.5 rounded-xl text-xs font-semibold cursor-pointer transition-colors ${activeSection === 'commissions' ? 'bg-[#EAB308] text-white shadow-sm' : 'text-[#78716C] hover:bg-[#FEFCE8] hover:text-[#1C1917]'}`}>
                            <ListFilter className="w-4 h-4"/>
                            Commission Overrides
                        </button>
                        <button onClick={() => { setActiveSection('payouts'); setError(''); setSuccess(''); }} className={`w-full flex items-center justify-between px-4 py-2.5 rounded-xl text-xs font-semibold cursor-pointer transition-colors ${activeSection === 'payouts' ? 'bg-[#EAB308] text-white shadow-sm' : 'text-[#78716C] hover:bg-[#FEFCE8] hover:text-[#1C1917]'}`}>
                            <div className="flex items-center gap-3">
                                <DollarSign className="w-4 h-4"/>
                                Payout Approvals
                            </div>
                            {payoutRequests.length > 0 && (
                                <span className="bg-[#D97706]/10 text-[#D97706] text-[9px] font-bold px-1.5 py-0.5 rounded border border-[#D97706]/20">
                                    {payoutRequests.length}
                                </span>
                            )}
                        </button>
                        <button onClick={() => { setActiveSection('users-mgmt'); setError(''); setSuccess(''); }} className={`w-full flex items-center gap-3 px-4 py-2.5 rounded-xl text-xs font-semibold cursor-pointer transition-colors ${activeSection === 'users-mgmt' ? 'bg-[#EAB308] text-white shadow-sm' : 'text-[#78716C] hover:bg-[#FEFCE8] hover:text-[#1C1917]'}`}>
                            <Users className="w-4 h-4"/>
                            User Management
                        </button>
                        <button onClick={() => { setActiveSection('ledger'); setError(''); setSuccess(''); }} className={`w-full flex items-center gap-3 px-4 py-2.5 rounded-xl text-xs font-semibold cursor-pointer transition-colors ${activeSection === 'ledger' ? 'bg-[#EAB308] text-white shadow-sm' : 'text-[#78716C] hover:bg-[#FEFCE8] hover:text-[#1C1917]'}`}>
                            <FileText className="w-4 h-4"/>
                            Platform Ledger
                        </button>
                        <button onClick={() => { setActiveSection('reviews'); setError(''); setSuccess(''); }} className={`w-full flex items-center gap-3 px-4 py-2.5 rounded-xl text-xs font-semibold cursor-pointer transition-colors ${activeSection === 'reviews' ? 'bg-[#EAB308] text-white shadow-sm' : 'text-[#78716C] hover:bg-[#FEFCE8] hover:text-[#1C1917]'}`}>
                            <ShieldAlert className="w-4 h-4"/> Review Moderation
                        </button>
                        <button onClick={()=>setActiveSection('support')} className={`w-full flex items-center gap-3 px-4 py-2.5 rounded-xl text-xs font-semibold ${activeSection==='support'?'bg-[#EAB308] text-white':'text-[#78716C]'}`}><Users className="w-4 h-4"/>Support Operations</button>
                        <button onClick={()=>setActiveSection('chat-moderation')} className={`w-full flex items-center gap-3 px-4 py-2.5 rounded-xl text-xs font-semibold ${activeSection==='chat-moderation'?'bg-[#EAB308] text-white':'text-[#78716C]'}`}><ShieldAlert className="w-4 h-4"/>Chat Moderation</button>
                        <button onClick={()=>setActiveSection('companies')} className={`w-full flex items-center gap-3 px-4 py-2.5 rounded-xl text-xs font-semibold ${activeSection==='companies'?'bg-[#EAB308] text-white text-xs font-semibold':'text-[#78716C]'}`}><Building2 className="w-4 h-4"/>Company Directory</button>
                    </nav>
                </div>

                <div className="space-y-2">
                    <button onClick={() => setIsProfileModalOpen(true)} className="w-full bg-[#FFFDF5] hover:bg-[#FEFCE8] border border-[#FED7AA] text-[#F97316] rounded-xl py-2 px-4 text-xs font-bold cursor-pointer flex items-center justify-center gap-2 shadow-sm">
                        <ProfileAvatar user={user} size="xs" />
                        <span>Profile & Settings</span>
                    </button>
                    <button onClick={logout} className="w-full bg-[#FAF6F0] hover:bg-[#FEFCE8] border border-[#E7E0D8] rounded-xl py-2 px-4 text-[#44403C] text-xs font-semibold cursor-pointer">
                        Sign Out Dashboard
                    </button>
                </div>
            </aside>

            {/* Main Body */}
            <main className="flex-grow flex flex-col h-screen overflow-hidden">
                <UserCategoryBanner />
                <div className="flex-grow p-6 lg:p-8 overflow-y-auto space-y-6">
                    {success && (
                        <div className="bg-[#16A34A]/10 border border-[#16A34A]/30 text-[#16A34A] text-sm p-4 rounded-xl flex items-center justify-between">
                            <span>{success}</span>
                            <button onClick={() => setSuccess('')} className="text-[#16A34A] font-bold text-xs cursor-pointer"><X className="w-4 h-4"/></button>
                        </div>
                    )}
                    {error && (
                        <div className="bg-[#DC2626]/10 border border-[#DC2626]/30 text-[#DC2626] text-sm p-4 rounded-xl flex items-center justify-between">
                            <span>{error}</span>
                            <button onClick={() => setError('')} className="text-[#DC2626] font-bold text-xs cursor-pointer"><X className="w-4 h-4"/></button>
                        </div>
                    )}

                    {/* Analytics Section */}
                    {activeSection === 'analytics' && (
                        <div className="space-y-6">
                            <h1 className="text-xl font-extrabold text-[#1C1917]">Platform Metrics Dashboard</h1>

                            <div className="bg-white border border-[#E7E0D8] rounded-2xl p-5 shadow-sm">
                                <div className="flex flex-wrap items-center justify-between gap-4">
                                    <div>
                                        <span className="block text-[10px] text-[#A8A29E] font-semibold uppercase">Service Area Configuration</span>
                                        <h2 className="text-sm font-bold text-[#1C1917] mt-0.5">Main Location: Rajouri Garden, Delhi</h2>
                                        <p className="text-xs text-[#78716C] mt-0.5">Latitude: 28.6419 · Longitude: 77.1219 · Service Radius: 40 KM</p>
                                    </div>
                                    <span className="px-3 py-1 rounded-full text-xs font-bold bg-[#DCFCE7] text-[#15803D]">
                                        ACTIVE
                                    </span>
                                </div>
                            </div>

                            {metrics ? <div className="grid grid-cols-2 md:grid-cols-5 gap-4">
                                <div className="bg-white border border-[#E7E0D8] rounded-2xl p-5 flex items-center gap-4 shadow-sm">
                                    <div className="p-3 rounded-xl bg-[#FEFCE8] text-[#EAB308]"><Users className="w-5 h-5"/></div>
                                    <div>
                                        <span className="block text-[10px] text-[#A8A29E] font-semibold uppercase">Total Users</span>
                                        <span className="text-lg font-black text-[#1C1917]">{(metrics.totalCustomers || 0) + (metrics.totalWorkers || 0)}</span>
                                    </div>
                                </div>
                                <div className="bg-white border border-[#E7E0D8] rounded-2xl p-5 flex items-center gap-4 shadow-sm">
                                    <div className="p-3 rounded-xl bg-[#FEFCE8] text-[#EAB308]"><ShoppingBag className="w-5 h-5"/></div>
                                    <div>
                                        <span className="block text-[10px] text-[#A8A29E] font-semibold uppercase">Active Orders</span>
                                        <span className="text-lg font-black text-[#1C1917]">{metrics.activeBookings || 0}</span>
                                    </div>
                                </div>
                                <div className="bg-white border border-[#E7E0D8] rounded-2xl p-5 flex items-center gap-4 shadow-sm">
                                    <div className="p-3 rounded-xl bg-[#F0FDF4] text-[#16A34A]"><DollarSign className="w-5 h-5"/></div>
                                    <div>
                                        <span className="block text-[10px] text-[#A8A29E] font-semibold uppercase">Gross Value</span>
                                        <span className="text-lg font-black text-[#1C1917]">₹{((metrics.grossBookingValue || 0) / 100).toFixed(0)}</span>
                                    </div>
                                </div>
                                <div className="bg-white border border-[#E7E0D8] rounded-2xl p-5 flex items-center gap-4 shadow-sm">
                                    <div className="p-3 rounded-xl bg-[#FEFCE8] text-[#D97706]"><DollarSign className="w-5 h-5"/></div>
                                    <div>
                                        <span className="block text-[10px] text-[#A8A29E] font-semibold uppercase">Rev Commission</span>
                                        <span className="text-lg font-black text-[#1C1917]">₹{((metrics.platformCommission || 0) / 100).toFixed(0)}</span>
                                    </div>
                                </div>
                                <div className="bg-white border border-[#E7E0D8] rounded-2xl p-5 flex items-center gap-4 shadow-sm">
                                    <div className="p-3 rounded-xl bg-[#FEF2F2] text-[#DC2626]"><UserCheck className="w-5 h-5"/></div>
                                    <div>
                                        <span className="block text-[10px] text-[#A8A29E] font-semibold uppercase">Pending Verification</span>
                                        <span className="text-lg font-black text-[#1C1917]">{metrics.pendingApprovals || 0}</span>
                                    </div>
                                </div>
                            </div> : (
                                <div className="grid grid-cols-2 md:grid-cols-5 gap-4" aria-label="Loading platform metrics" aria-busy="true">
                                    {Array.from({ length: 5 }, (_, index) => (
                                        <div key={index} className="h-24 rounded-2xl border border-[#E7E0D8] bg-white animate-pulse" />
                                    ))}
                                </div>
                            )}

                            <div className="bg-white border border-[#E7E0D8] rounded-3xl p-6 shadow-sm">
                                <h3 className="font-bold text-[#1C1917] text-sm mb-4">Revenue & Commissions Growth Trend</h3>
                                <div className="h-64">
                                    {metrics ? (
                                        <Suspense fallback={<div className="h-full rounded-xl bg-[#FAF6F0] animate-pulse" aria-label="Loading analytics chart" />}>
                                            <AdminAnalyticsChart />
                                        </Suspense>
                                    ) : (
                                        <div className="h-full rounded-xl bg-[#FAF6F0] animate-pulse" aria-hidden="true" />
                                    )}
                                </div>
                            </div>
                        </div>
                    )}

                    {/* Verification Queue Section */}
                    {activeSection === 'queue' && (
                        <div className="space-y-6">
                            <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
                                <h1 className="text-xl font-extrabold text-[#1C1917]">Worker Onboarding Verification Queue</h1>
                                <div className="flex gap-2">
                                    {['PENDING_APPROVAL', 'CHANGES_REQUIRED', 'APPROVED', 'REJECTED', 'SUSPENDED'].map((status) => (
                                        <button
                                            key={status}
                                            onClick={() => { setQueueFilter(status); fetchVerificationQueue(status); }}
                                            className={`px-3 py-1.5 rounded-xl text-xs font-bold border transition-colors cursor-pointer ${
                                                queueFilter === status 
                                                    ? 'bg-[#FEFCE8] border-[#EAB308] text-[#EAB308]' 
                                                    : 'bg-white border-[#E7E0D8] text-[#78716C] hover:bg-[#FAF6F0]'
                                            }`}
                                        >
                                            {status.replace('_', ' ')}
                                        </button>
                                    ))}
                                </div>
                            </div>
                            
                            {sectionDataLoading ? <AdminSectionFallback /> : pendingWorkers.length === 0 ? (
                                <div className="bg-white border border-[#E7E0D8] rounded-3xl p-8 text-center text-[#78716C] text-sm shadow-sm">
                                    No submissions found for status '{queueFilter.replace('_', ' ')}'.
                                </div>
                            ) : (
                                <div className="grid grid-cols-1 gap-4">
                                    {pendingWorkers.map((sub) => (
                                        <div key={sub._id} className="bg-white border border-[#E7E0D8] rounded-2xl p-5 flex flex-col md:flex-row md:items-center md:justify-between gap-4 shadow-sm">
                                            <div>
                                                <div className="flex items-center gap-3 mb-2">
                                                    <div className="w-10 h-10 rounded-xl bg-[#FEFCE8] border border-[#FEF08A] flex items-center justify-center font-bold text-[#EAB308] text-sm">
                                                        {sub.profileSnapshot?.fullName ? sub.profileSnapshot.fullName[0] : (sub.workerId?.name ? sub.workerId.name[0] : 'W')}
                                                    </div>
                                                    <div>
                                                        <div className="flex items-center gap-2">
                                                            <h3 className="font-bold text-[#1C1917] text-sm">{sub.profileSnapshot?.fullName || sub.workerId?.name}</h3>
                                                            <span className={`text-[9px] font-bold px-2 py-0.5 rounded-full border ${
                                                                sub.status === 'APPROVED' ? 'bg-[#F0FDF4] border-[#86EFAC] text-[#16A34A]' :
                                                                sub.status === 'CHANGES_REQUIRED' ? 'bg-[#FEFCE8] border-[#FEF08A] text-[#EAB308]' :
                                                                sub.status === 'REJECTED' ? 'bg-[#FEF2F2] border-[#FCA5A5] text-[#DC2626]' :
                                                                sub.status === 'SUSPENDED' ? 'bg-[#FEF2F2] border-[#FCA5A5] text-[#DC2626]' :
                                                                'bg-[#FEFCE8] border-[#FEF08A] text-[#EAB308]'
                                                            }`}>
                                                                {sub.status.replace('_', ' ')}
                                                            </span>
                                                        </div>
                                                        <span className="text-[10px] text-[#78716C]">Version {sub.version} · Submitted {new Date(sub.submittedAt).toLocaleDateString()}</span>
                                                        {sub.workerVerification && (
                                                            <span className="block mt-1 text-[10px] text-[#78716C]">
                                                                {sub.workerVerification.driverType === 'AGENCY'
                                                                    ? `Agency: ${sub.workerVerification.agencyVerificationStatus} · `
                                                                    : ''}
                                                                Super Admin: {sub.workerVerification.superAdminVerificationStatus}
                                                            </span>
                                                        )}
                                                    </div>
                                                </div>
                                                <p className="text-xs text-[#78716C] line-clamp-2 max-w-lg">{sub.profileSnapshot?.bio}</p>
                                            </div>

                                            <button 
                                                onClick={async () => {
                                                    setSelectedReview(sub);
                                                    setDecryptedNumber('');
                                                    if (sub.documentIds && sub.documentIds.length > 0) {
                                                        selectPreviewDocument(sub.documentIds[0]);
                                                    }
                                                }} 
                                                className="btn-primary-gradient font-bold text-xs py-2 px-4 rounded-xl cursor-pointer"
                                            >
                                                Audit Documents
                                            </button>
                                        </div>
                                    ))}
                                </div>
                            )}

                            {selectedReview && (
                                <div className="bg-white border border-[#E7E0D8] rounded-3xl p-6 space-y-6 shadow-md">
                                    <div className="flex items-center justify-between border-b border-[#E7E0D8] pb-3">
                                        <h3 className="font-bold text-[#1C1917] text-base">
                                            KYC Document Auditor: {selectedReview.profileSnapshot?.fullName || selectedReview.workerId?.name}
                                        </h3>
                                        <button onClick={() => { setSelectedReview(null); setDecryptedNumber(''); setActivePreviewDoc(null); }} className="text-[#78716C] hover:text-[#1C1917] cursor-pointer text-xs font-bold border border-[#E7E0D8] rounded-xl px-3 py-1 bg-[#FAF6F0]">
                                            Close Auditor
                                        </button>
                                    </div>
                                    <p className="text-xs text-[#78716C]">
                                        Submission received {selectedReview.submittedAt ? new Date(selectedReview.submittedAt).toLocaleString() : 'date unavailable'}.
                                    </p>
                                    {selectedReview.workerVerification && (
                                        <div className="rounded-xl border border-[#E7E0D8] bg-[#FAF6F0] p-3 text-xs text-[#57534E]">
                                            {selectedReview.workerVerification.driverType === 'AGENCY' && (
                                                <p>Agency verification: <strong>{selectedReview.workerVerification.agencyVerificationStatus}</strong>
                                                    {selectedReview.workerVerification.agencyRejectionReason ? ` · ${selectedReview.workerVerification.agencyRejectionReason}` : ''}
                                                </p>
                                            )}
                                            <p>Super Admin verification: <strong>{selectedReview.workerVerification.superAdminVerificationStatus}</strong>
                                                {selectedReview.workerVerification.superAdminRejectionReason ? ` · ${selectedReview.workerVerification.superAdminRejectionReason}` : ''}
                                            </p>
                                            {selectedReview.workerVerification.rejectionReason && <p>Overall reason: {selectedReview.workerVerification.rejectionReason}</p>}
                                        </div>
                                    )}

                                    <div className="grid grid-cols-1 lg:grid-cols-3 gap-8">
                                        {/* Left Column: Documents List */}
                                        <div className="space-y-4">
                                            <span className="text-xs font-semibold text-[#44403C] uppercase tracking-wider block">Submitted Credentials</span>
                                            
                                            <div className="space-y-4">
                                                {Object.entries(groupedReviewDocuments).length ? Object.entries(groupedReviewDocuments).map(([documentType, documents]) => (
                                                    <section key={documentType} className="space-y-2">
                                                        <h4 className="text-[10px] font-extrabold uppercase tracking-wider text-[#78716C]">
                                                            {documentType.replaceAll('_', ' ')} · {documents.length}
                                                        </h4>
                                                        {documents.map((doc) => (
                                                            <div
                                                                key={doc._id}
                                                                onClick={() => selectPreviewDocument(doc)}
                                                                className={`border rounded-2xl p-4 flex flex-col gap-2 transition-all cursor-pointer ${
                                                                    activePreviewDoc?._id === doc._id
                                                                        ? 'border-[#EAB308] bg-[#FEFCE8]'
                                                                        : 'border-[#E7E0D8] bg-[#FAF6F0] hover:bg-white'
                                                                }`}
                                                            >
                                                                <div className="flex items-center justify-between gap-2">
                                                                    <span className="font-bold text-[#1C1917] text-xs">
                                                                        {doc.frontFileName || doc.backFileName || documentType.replaceAll('_', ' ')}
                                                                    </span>
                                                                    <span className={`text-[9px] font-bold px-2 py-0.5 rounded-full ${
                                                                        doc.verificationStatus === 'APPROVED' ? 'bg-[#16A34A]/10 text-[#16A34A]' :
                                                                        doc.verificationStatus === 'CHANGES_REQUIRED' ? 'bg-[#D97706]/10 text-[#D97706]' :
                                                                        doc.verificationStatus === 'REJECTED' ? 'bg-[#DC2626]/10 text-[#DC2626]' :
                                                                        'bg-[#78716C]/10 text-[#78716C]'
                                                                    }`}>
                                                                        {doc.verificationStatus || 'UNKNOWN'}
                                                                    </span>
                                                                </div>
                                                                <div className="flex flex-wrap gap-x-3 gap-y-1 text-[10px] text-[#78716C]">
                                                                    <span>{doc.isCurrent ? 'Current document' : `History · version ${doc.version}`}</span>
                                                                    <span>Uploaded {doc.uploadedAt ? new Date(doc.uploadedAt).toLocaleDateString() : 'date unavailable'}</span>
                                                                    {doc.documentNumberLast4 && <span>Last 4: •••• {doc.documentNumberLast4}</span>}
                                                                    {doc.issueDate && <span>Issued: {new Date(doc.issueDate).toLocaleDateString()}</span>}
                                                                    {doc.expiryDate && doc.documentType !== 'AADHAAR' && doc.documentType !== 'PAN' && <span>Expires: {new Date(doc.expiryDate).toLocaleDateString()}</span>}
                                                                    {doc.issuingAuthority && <span>Issuer: {doc.issuingAuthority}</span>}
                                                                    {doc.scanStatus && <span>Scan: {doc.scanStatus.replaceAll('_', ' ')}</span>}
                                                                    {doc.fileSize && <span>Front file: {Math.ceil(doc.fileSize / 1024)} KB</span>}
                                                                    {doc.backFileSize && <span>Back file: {Math.ceil(doc.backFileSize / 1024)} KB</span>}
                                                                </div>
                                                                {doc.reviewComment && <p className="text-[10px] text-red-700">{doc.reviewComment}</p>}
                                                                {decryptedNumber && activePreviewDoc?._id === doc._id && (
                                                                    <span className="block text-[10px] text-[#EAB308] font-mono font-bold mt-1">Decrypted: {decryptedNumber}</span>
                                                                )}
                                                                {doc.hasDocumentNumber && user?.role === 'SUPER_ADMIN' && (
                                                                    <div className="flex gap-2 justify-end mt-1">
                                                                        <button
                                                                            onClick={(event) => { event.stopPropagation(); handleViewDecryptedDoc(doc._id); }}
                                                                            className="bg-white border border-[#E7E0D8] hover:border-[#EAB308] text-[#44403C] font-bold text-[9px] py-1 px-2.5 rounded-lg cursor-pointer"
                                                                        >
                                                                            Decrypt ID
                                                                        </button>
                                                                    </div>
                                                                )}
                                                            </div>
                                                        ))}
                                                    </section>
                                                )) : (
                                                    <p className="rounded-xl border border-[#E7E0D8] bg-[#FAF6F0] p-4 text-xs text-[#78716C]">
                                                        No document records are linked to this submission.
                                                    </p>
                                                )}
                                            </div>
                                        </div>

                                        {/* Center Column: Preview Canvas */}
                                        <div className="space-y-4">
                                            <span className="text-xs font-semibold text-[#44403C] uppercase tracking-wider block">Document Canvas</span>
                                            
                                            {activePreviewDoc ? (
                                                <div className="space-y-3">
                                                    <div className="flex gap-2">
                                                        {['front', 'back'].map((side) => {
                                                            const sideAvailable = side === 'front'
                                                                ? Boolean(activePreviewDoc.hasFront)
                                                                : Boolean(activePreviewDoc.hasBack);
                                                            return (
                                                                <button
                                                                    key={side}
                                                                    type="button"
                                                                    disabled={!sideAvailable}
                                                                    onClick={() => setPreviewSide(side)}
                                                                    className={`px-3 py-1.5 rounded-lg border text-xs font-bold capitalize ${
                                                                        previewSide === side
                                                                            ? 'border-[#EAB308] bg-[#FEFCE8] text-[#1C1917]'
                                                                            : 'border-[#E7E0D8] bg-white text-[#57534E]'
                                                                    } disabled:opacity-40 disabled:cursor-not-allowed`}
                                                                >
                                                                    {side}
                                                                </button>
                                                            );
                                                        })}
                                                    </div>
                                                    <div className="border border-[#E7E0D8] bg-[#FAF6F0] rounded-3xl p-5 relative overflow-hidden h-64 flex items-center justify-center">
                                                        <div className="absolute top-3 right-3 flex gap-2 z-10">
                                                            <button onClick={() => setZoomScale(Math.min(zoomScale + 0.2, 2))} className="bg-white p-1.5 rounded-lg border border-[#E7E0D8] text-[#1C1917] cursor-pointer shadow-sm"><ZoomIn className="w-3.5 h-3.5"/></button>
                                                            <button onClick={() => setZoomScale(Math.max(zoomScale - 0.2, 0.5))} className="bg-white p-1.5 rounded-lg border border-[#E7E0D8] text-[#1C1917] cursor-pointer shadow-sm"><ZoomOut className="w-3.5 h-3.5"/></button>
                                                            <button onClick={() => setRotateDeg(rotateDeg + 90)} className="bg-white p-1.5 rounded-lg border border-[#E7E0D8] text-[#1C1917] cursor-pointer shadow-sm"><RotateCw className="w-3.5 h-3.5"/></button>
                                                        </div>
                                                        
                                                        {documentPreviewLoading ? (
                                                            <div className="text-xs font-bold text-[#78716C]">Loading protected preview...</div>
                                                        ) : documentPreviewError ? (
                                                            <div className="text-center text-xs font-bold text-[#DC2626] px-6">{documentPreviewError}</div>
                                                        ) : documentPreviewMime === 'application/pdf' ? (
                                                            <div className="text-center p-4">
                                                                <FileText className="w-12 h-12 text-[#A8A29E] mx-auto mb-2"/>
                                                                <span className="text-xs font-bold text-[#57534E]">PDF Document Uploaded</span>
                                                                <a 
                                                                    href={documentPreviewUrl} 
                                                                    target="_blank" 
                                                                    rel="noopener noreferrer"
                                                                    className="block text-[10px] text-[#EAB308] font-bold mt-1 underline"
                                                                >
                                                                    Open PDF In New Tab
                                                                </a>
                                                            </div>
                                                        ) : documentPreviewUrl ? (
                                                            <img 
                                                                src={documentPreviewUrl} 
                                                                alt="Doc Preview" 
                                                                style={{ transform: `scale(${zoomScale}) rotate(${rotateDeg}deg)`, transition: 'transform 0.2s ease-in-out' }} 
                                                                className="max-h-full max-w-full rounded-lg object-contain"
                                                            />
                                                        ) : null}
                                                    </div>

                                                    {/* Document decision board */}
                                                    {selectedReview.status === 'PENDING_APPROVAL' && (
                                                        <div className="bg-[#FAF6F0] p-4 border border-[#E7E0D8] rounded-2xl space-y-3">
                                                            <div className="text-[10px] font-bold uppercase tracking-wider text-[#57534E]">Review Selected ({activePreviewDoc.documentType})</div>
                                                            <div className="flex gap-2">
                                                                <button 
                                                                    onClick={() => handleDocVerifyAction(selectedReview._id, activePreviewDoc._id, 'APPROVE')}
                                                                    className="flex-1 bg-[#16A34A] hover:bg-[#15803D] text-white text-xs font-bold py-2 rounded-xl cursor-pointer"
                                                                >
                                                                    Approve
                                                                </button>
                                                                <button 
                                                                    onClick={() => handleDocVerifyAction(selectedReview._id, activePreviewDoc._id, 'REQUEST_CHANGES')}
                                                                    className="flex-1 bg-[#D97706] hover:bg-[#B45309] text-white text-xs font-bold py-2 rounded-xl cursor-pointer"
                                                                >
                                                                    Request Changes
                                                                </button>
                                                            </div>
                                                        </div>
                                                    )}
                                                </div>
                                            ) : (
                                                <div className="border border-[#E7E0D8] bg-[#FAF6F0] rounded-3xl h-64 flex items-center justify-center text-xs text-[#78716C]">
                                                    Select a document to preview
                                                </div>
                                            )}
                                        </div>

                                        {/* Right Column: Final Board */}
                                        <div className="space-y-4">
                                            <span className="text-xs font-semibold text-[#44403C] uppercase tracking-wider block">Auditor Decision Board</span>
                                            
                                            <div className="bg-[#FAF6F0] border border-[#E7E0D8] rounded-2xl p-5 space-y-4">
                                                {user?.role !== 'ADMIN' ? (
                                                    <p className="text-xs text-[#78716C]">Only Admin can make final worker verification decisions.</p>
                                                ) : (
                                                    <div className="space-y-4">
                                                <div>
                                                    <label className="block text-[10px] font-semibold text-[#44403C] uppercase tracking-wider mb-1.5">Reason Code</label>
                                                    <select 
                                                        value={reviewReasonCode} 
                                                        onChange={(e) => setReviewReasonCode(e.target.value)}
                                                        className="w-full bg-white border border-[#E7E0D8] rounded-xl py-2 px-3 text-[#1C1917] text-xs outline-none"
                                                    >
                                                        <option value="INVALID_DOCUMENT">Invalid Document Photo</option>
                                                        <option value="EXPIRED_DOCUMENT">Document Expired</option>
                                                        <option value="NAME_MISMATCH">Name Mismatch</option>
                                                        <option value="AGE_REQUIREMENT_NOT_MET">Under 18 Years Old</option>
                                                        <option value="INCORRECT_NUMBER">Incorrect Document Identifier</option>
                                                        <option value="SUSPECTED_FRAUD">Suspected Fraudulent Document</option>
                                                    </select>
                                                </div>

                                                <div>
                                                    <label className="block text-[10px] font-semibold text-[#44403C] uppercase tracking-wider mb-1.5">Mandatory Decision Notes</label>
                                                    <textarea 
                                                        rows={4} 
                                                        value={reviewReason} 
                                                        onChange={(e) => setReviewReason(e.target.value)} 
                                                        placeholder="Write detailed reason notes..." 
                                                        className="w-full bg-white border border-[#E7E0D8] focus:border-[#EAB308] rounded-xl py-2.5 px-4 text-[#1C1917] text-xs outline-none resize-none"
                                                    />
                                                </div>

                                                {selectedReview.status === 'PENDING_APPROVAL' ? (
                                                    <div className="flex flex-col gap-2">
                                                        <button 
                                                            onClick={() => handleFinalVerifyAction(selectedReview._id, 'APPROVE')} 
                                                            disabled={loading} 
                                                            className="w-full bg-[#16A34A] hover:bg-[#15803D] text-white font-bold text-xs py-2.5 rounded-xl cursor-pointer"
                                                        >
                                                            Final Approve Profile
                                                        </button>
                                                        <div className="grid grid-cols-2 gap-2">
                                                            <button 
                                                                onClick={() => handleFinalVerifyAction(selectedReview._id, 'REQUEST_CHANGES')} 
                                                                disabled={loading} 
                                                                className="bg-[#D97706] hover:bg-[#B45309] text-white font-bold text-xs py-2 rounded-xl cursor-pointer"
                                                            >
                                                                Request Corrections
                                                            </button>
                                                            <button 
                                                                onClick={() => handleFinalVerifyAction(selectedReview._id, 'REJECT')} 
                                                                disabled={loading} 
                                                                className="bg-[#DC2626] hover:bg-[#B91C1C] text-white font-bold text-xs py-2 rounded-xl cursor-pointer"
                                                            >
                                                                Reject Profile
                                                            </button>
                                                        </div>
                                                    </div>
                                                ) : (
                                                    <div className="flex flex-col gap-2 pt-2 border-t border-[#E7E0D8]">
                                                        {selectedReview.status === 'APPROVED' ? (
                                                            <button 
                                                                onClick={() => handleSuspendRestoreWorker(selectedReview.workerId?._id || selectedReview.profileSnapshot?.userId, 'SUSPEND')}
                                                                className="w-full bg-[#DC2626] hover:bg-[#B91C1C] text-white font-bold text-xs py-2.5 rounded-xl cursor-pointer"
                                                            >
                                                                Suspend Worker Account
                                                            </button>
                                                        ) : selectedReview.status === 'SUSPENDED' ? (
                                                            <button 
                                                                onClick={() => handleSuspendRestoreWorker(selectedReview.workerId?._id || selectedReview.profileSnapshot?.userId, 'RESTORE')}
                                                                className="w-full bg-[#16A34A] hover:bg-[#15803D] text-white font-bold text-xs py-2.5 rounded-xl cursor-pointer"
                                                            >
                                                                Restore Worker Account
                                                            </button>
                                                        ) : (
                                                            <span className="text-center text-[10px] text-[#A8A29E]">No overrides allowed for this review state.</span>
                                                        )}
                                                    </div>
                                                        )}
                                                    </div>
                                                )}
                                            </div>
                                        </div>
                                    </div>
                                </div>
                            )}
                        </div>
                    )}

                    {/* Service Categories Section */}
                    {activeSection === 'categories' && (
                        <div className="grid grid-cols-1 lg:grid-cols-3 gap-8">
                            <div className="lg:col-span-2 space-y-4">
                                <h1 className="text-xl font-extrabold text-[#1C1917]">Service Catalog & Admin Controls</h1>
                                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                                    {sectionDataLoading && <AdminSectionFallback />}
                                    {categories.map((cat) => (
                                        <div key={cat._id} className="bg-white border border-[#E7E0D8] rounded-2xl p-5 flex flex-col justify-between gap-3 shadow-sm">
                                            <div>
                                                <div className="flex items-start justify-between mb-1">
                                                    <h3 className="font-bold text-[#1C1917] text-sm">{cat.name}</h3>
                                                    <span className={`text-[9px] font-bold px-2.5 py-0.5 rounded-full border uppercase ${
                                                        (cat.status === 'ACTIVE' || (!cat.status && cat.isActive !== false)) ? 'bg-[#F0FDF4] border-[#86EFAC] text-[#16A34A]' :
                                                        cat.status === 'DRAFT' ? 'bg-[#FEFCE8] border-[#FEF08A] text-[#EAB308]' :
                                                        cat.status === 'INACTIVE' ? 'bg-[#FFEDD5] border-[#FED7AA] text-[#F97316]' :
                                                        'bg-[#FEF2F2] border-[#FCA5A5] text-[#DC2626]'
                                                    }`}>
                                                        {cat.status || (cat.isActive !== false ? 'ACTIVE' : 'INACTIVE')}
                                                    </span>
                                                </div>
                                                <p className="text-[#78716C] text-xs line-clamp-2">{cat.description}</p>
                                                <div className="flex flex-wrap items-center gap-2 mt-3 text-[10px] font-semibold">
                                                    <span className="bg-[#FEFCE8] text-[#EAB308] px-2 py-0.5 rounded-full border border-[#FEF08A]">
                                                        Commission: {cat.defaultCommission}%
                                                    </span>
                                                </div>
                                            </div>

                                            <div className="flex items-center justify-between pt-2 border-t border-[#F5F0E8] text-xs">
                                                <div className="flex items-center gap-1">
                                                    <button
                                                        type="button"
                                                        onClick={() => openSubcategoryManager(cat._id)}
                                                        className="text-[10px] font-bold px-2 py-1 rounded-lg border border-[#E7E0D8] text-[#57534E] hover:bg-[#FAF6F0]"
                                                    >
                                                        Manage Subcategories ({subcategories.filter(item => String(item.categoryId?._id || item.categoryId) === String(cat._id)).length})
                                                    </button>
                                                    <button
                                                        onClick={() => handleToggleCategoryStatus(cat._id, 'ACTIVE')}
                                                        disabled={cat.status === 'ACTIVE'}
                                                        className={`text-[10px] font-bold px-2 py-1 rounded-lg border cursor-pointer ${cat.status === 'ACTIVE' ? 'opacity-50 border-gray-200 text-gray-400' : 'bg-[#16A34A]/10 text-[#16A34A] border-[#16A34A]/30'}`}
                                                    >
                                                        Activate
                                                    </button>
                                                    <button
                                                        onClick={() => handleToggleCategoryStatus(cat._id, 'INACTIVE')}
                                                        disabled={cat.status === 'INACTIVE'}
                                                        className={`text-[10px] font-bold px-2 py-1 rounded-lg border cursor-pointer ${cat.status === 'INACTIVE' ? 'opacity-50 border-gray-200 text-gray-400' : 'bg-[#F97316]/10 text-[#F97316] border-[#F97316]/30'}`}
                                                    >
                                                        Deactivate
                                                    </button>
                                                    <button
                                                        onClick={() => handleToggleCategoryStatus(cat._id, 'DRAFT')}
                                                        disabled={cat.status === 'DRAFT'}
                                                        className={`text-[10px] font-bold px-2 py-1 rounded-lg border cursor-pointer ${cat.status === 'DRAFT' ? 'opacity-50 border-gray-200 text-gray-400' : 'bg-[#EAB308]/10 text-[#EAB308] border-[#EAB308]/30'}`}
                                                    >
                                                        Draft
                                                    </button>
                                                </div>

                                                <button
                                                    onClick={() => setDeleteModal({ open: true, id: cat._id, name: cat.name })}
                                                    className="flex items-center gap-1 text-[#EF4444] hover:bg-[#FEF2F2] text-[10px] font-bold px-2.5 py-1 rounded-lg border border-[#FECACA] hover:border-[#EF4444] transition-colors"
                                                >
                                                    <Trash2 className="w-3 h-3" />
                                                    Archive
                                                </button>
                                            </div>
                                        </div>
                                    ))}
                                </div>
                            </div>

                            <form onSubmit={handleCreateCategory} className="bg-white border border-[#E7E0D8] rounded-3xl p-6 space-y-4 shadow-sm">
                                <h3 className="font-bold text-[#1C1917] text-sm pb-2 border-b border-[#E7E0D8]">Add New Service Category</h3>
                                <div className="space-y-3">
                                    <div>
                                        <label className="block text-[10px] font-semibold text-[#44403C] uppercase tracking-wider mb-1">Service Name *</label>
                                        <input type="text" value={catName} onChange={(e) => setCatName(e.target.value)} placeholder="e.g. Elderly Care Specialist" className="w-full bg-[#FAF6F0] border border-[#E7E0D8] rounded-xl py-2 px-3 text-[#1C1917] text-xs outline-none" required/>
                                    </div>
                                    <div>
                                        <label className="block text-[10px] font-semibold text-[#44403C] uppercase tracking-wider mb-1">Description *</label>
                                        <textarea rows={2} value={catDesc} onChange={(e) => setCatDesc(e.target.value)} placeholder="Full description of service scope..." className="w-full bg-[#FAF6F0] border border-[#E7E0D8] rounded-xl py-2 px-3 text-[#1C1917] text-xs outline-none resize-none" required/>
                                    </div>
                                    <div className="grid grid-cols-2 gap-2">
                                        <div>
                                            <label className="block text-[10px] font-semibold text-[#44403C] uppercase tracking-wider mb-1">Commission (%)</label>
                                            <input type="number" value={catCommission} onChange={(e) => setCatCommission(Number(e.target.value))} className="w-full bg-[#FAF6F0] border border-[#E7E0D8] rounded-xl py-2 px-3 text-[#1C1917] text-xs outline-none"/>
                                        </div>
                                        <div>
                                            <label className="block text-[10px] font-semibold text-[#44403C] uppercase tracking-wider mb-1">Initial Status</label>
                                            <select value={catStatus} onChange={(e) => setCatStatus(e.target.value)} className="w-full bg-[#FAF6F0] border border-[#E7E0D8] rounded-xl py-2 px-3 text-[#1C1917] text-xs outline-none cursor-pointer">
                                                <option value="ACTIVE">ACTIVE</option>
                                                <option value="DRAFT">DRAFT</option>
                                                <option value="INACTIVE">INACTIVE</option>
                                                <option value="ARCHIVED">ARCHIVED</option>
                                            </select>
                                        </div>
                                    </div>
                                    <button type="submit" className="w-full btn-primary-gradient font-bold text-xs py-2.5 rounded-xl cursor-pointer mt-2">
                                        Create Service Category
                                    </button>
                                </div>
                            </form>

                            {managedCategoryId && (
                                <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4" role="dialog" aria-modal="true" aria-labelledby="subcategory-manager-title">
                                    <div className="w-full max-w-4xl max-h-[90vh] overflow-y-auto rounded-3xl bg-[#FAF6F0] p-5 shadow-2xl">
                                        <div className="mb-5 flex items-start justify-between gap-4">
                                            <div>
                                                <h2 id="subcategory-manager-title" className="text-lg font-extrabold text-[#1C1917]">Manage Subcategories</h2>
                                                <p className="mt-1 text-xs text-[#78716C]">Parent category: {categories.find(category => category._id === managedCategoryId)?.name || 'Unavailable category'}</p>
                                            </div>
                                            <button type="button" onClick={closeSubcategoryManager} aria-label="Close subcategory manager" className="rounded-lg border border-[#E7E0D8] px-3 py-1 text-sm font-bold text-[#57534E] hover:bg-white">Close</button>
                                        </div>
                                        <div className="grid grid-cols-1 gap-5 lg:grid-cols-3">
                                            <div className="space-y-3 lg:col-span-2">
                                                {sectionDataLoading ? <AdminSectionFallback /> : subcategories.filter(item => String(item.categoryId?._id || item.categoryId) === String(managedCategoryId)).length === 0 ? (
                                                    <div className="rounded-2xl border border-[#E7E0D8] bg-white p-5 text-xs text-[#78716C]">No subcategories for this parent category yet.</div>
                                                ) : subcategories
                                                    .filter(item => String(item.categoryId?._id || item.categoryId) === String(managedCategoryId))
                                                    .map(subcategory => {
                                                        const isArchived = subcategory.status === 'ARCHIVED' || Boolean(subcategory.deletedAt);
                                                        const isActive = subcategory.status === 'ACTIVE' && subcategory.isActive !== false;
                                                        const status = isArchived ? 'ARCHIVED' : isActive ? 'ACTIVE' : 'INACTIVE';
                                                        return (
                                                            <div key={subcategory._id} className="flex flex-col justify-between gap-3 rounded-2xl border border-[#E7E0D8] bg-white p-4 sm:flex-row sm:items-center">
                                                                <div>
                                                                    <div className="flex items-center gap-2">
                                                                        <h3 className="text-sm font-bold text-[#1C1917]">{subcategory.name}</h3>
                                                                        <span className={`rounded-full border px-2 py-0.5 text-[9px] font-bold ${status === 'ACTIVE' ? 'border-[#86EFAC] bg-[#F0FDF4] text-[#16A34A]' : status === 'INACTIVE' ? 'border-[#FED7AA] bg-[#FFEDD5] text-[#C2410C]' : 'border-[#FCA5A5] bg-[#FEF2F2] text-[#DC2626]'}`}>{status}</span>
                                                                    </div>
                                                                    <p className="mt-1 text-[11px] text-[#78716C]">Parent category: {categories.find(category => category._id === managedCategoryId)?.name || 'Unavailable category'}</p>
                                                                    <p className="mt-1 text-[11px] font-semibold text-[#1C1917]">₹{Number(subcategory.basePrice ?? 0).toFixed(0)} · {subcategory.pricingType || 'HOURLY'} · Min {subcategory.minimumDuration ?? 1}</p>
                                                                    {subcategory.description ? <p className="mt-1 text-xs text-[#57534E]">{subcategory.description}</p> : null}
                                                                </div>
                                                                <div className="flex items-center gap-2">
                                                                    <button type="button" disabled={isArchived} onClick={() => handleEditSubcategory(subcategory)} className="rounded-lg border border-[#E7E0D8] px-3 py-1.5 text-[10px] font-bold text-[#57534E] hover:bg-[#FAF6F0] disabled:opacity-40">Edit</button>
                                                                    {!isArchived && (
                                                                        <>
                                                                            <button type="button" onClick={() => handleToggleSubcategoryStatus(subcategory._id, isActive ? 'INACTIVE' : 'ACTIVE')} className={`rounded-lg border px-3 py-1.5 text-[10px] font-bold ${isActive ? 'border-[#FED7AA] text-[#C2410C] hover:bg-[#FFF7ED]' : 'border-[#86EFAC] text-[#15803D] hover:bg-[#F0FDF4]'}`}>{isActive ? 'Deactivate' : 'Activate'}</button>
                                                                            <button type="button" onClick={() => handleArchiveSubcategory(subcategory)} className="rounded-lg border border-[#FECACA] px-3 py-1.5 text-[10px] font-bold text-[#DC2626] hover:bg-[#FEF2F2]">Archive</button>
                                                                        </>
                                                                    )}
                                                                </div>
                                                            </div>
                                                        );
                                                    })}
                                            </div>
                                            <form onSubmit={handleSaveSubcategory} className="space-y-4 rounded-3xl border border-[#E7E0D8] bg-white p-5 shadow-sm">
                                                <div className="flex items-center justify-between gap-2 border-b border-[#E7E0D8] pb-2">
                                                    <h3 className="text-sm font-bold text-[#1C1917]">{editingSubcategoryId ? 'Edit Subcategory' : 'Add Subcategory'}</h3>
                                                    {editingSubcategoryId ? <button type="button" onClick={() => { resetSubcategoryForm(); setSubcategoryCategoryId(managedCategoryId); }} className="text-[10px] font-bold text-[#78716C] hover:text-[#1C1917]">Cancel</button> : null}
                                                </div>
                                                <p className="rounded-xl bg-[#FAF6F0] px-3 py-2 text-xs text-[#57534E]">Parent category: <strong>{categories.find(category => category._id === managedCategoryId)?.name || 'Unavailable category'}</strong></p>
                                                <div>
                                                    <label className="mb-1 block text-[10px] font-semibold uppercase tracking-wider text-[#44403C]">Subcategory Name *</label>
                                                    <input value={subcategoryName} onChange={(event) => setSubcategoryName(event.target.value)} maxLength={120} className="w-full rounded-xl border border-[#E7E0D8] bg-[#FAF6F0] px-3 py-2 text-xs text-[#1C1917] outline-none" required />
                                                </div>
                                                <div className="grid grid-cols-3 gap-2">
                                                    <div>
                                                        <label className="mb-1 block text-[10px] font-semibold uppercase tracking-wider text-[#44403C]">Base Price (₹)</label>
                                                        <input type="number" min="0" step="1" value={subcategoryBasePrice} onChange={(event) => setSubcategoryBasePrice(event.target.value)} className="w-full rounded-xl border border-[#E7E0D8] bg-[#FAF6F0] px-3 py-2 text-xs text-[#1C1917] outline-none" required />
                                                    </div>
                                                    <div>
                                                        <label className="mb-1 block text-[10px] font-semibold uppercase tracking-wider text-[#44403C]">Pricing Type</label>
                                                        <select value={subcategoryPricingType} onChange={(event) => setSubcategoryPricingType(event.target.value)} className="w-full rounded-xl border border-[#E7E0D8] bg-[#FAF6F0] px-2 py-2 text-xs text-[#1C1917] outline-none">
                                                            <option value="HOURLY">HOURLY</option>
                                                            <option value="FIXED">FIXED</option>
                                                            <option value="DAILY">DAILY</option>
                                                        </select>
                                                    </div>
                                                    <div>
                                                        <label className="mb-1 block text-[10px] font-semibold uppercase tracking-wider text-[#44403C]">Min Duration</label>
                                                        <input type="number" min="1" step="1" value={subcategoryMinDuration} onChange={(event) => setSubcategoryMinDuration(event.target.value)} className="w-full rounded-xl border border-[#E7E0D8] bg-[#FAF6F0] px-3 py-2 text-xs text-[#1C1917] outline-none" required />
                                                    </div>
                                                </div>
                                                <div>
                                                    <label className="mb-1 block text-[10px] font-semibold uppercase tracking-wider text-[#44403C]">Description</label>
                                                    <textarea rows={3} value={subcategoryDescription} onChange={(event) => setSubcategoryDescription(event.target.value)} maxLength={1000} className="w-full resize-none rounded-xl border border-[#E7E0D8] bg-[#FAF6F0] px-3 py-2 text-xs text-[#1C1917] outline-none" />
                                                </div>
                                                <button type="submit" className="btn-primary-gradient w-full cursor-pointer rounded-xl py-2.5 text-xs font-bold">{editingSubcategoryId ? 'Save Subcategory' : 'Create Subcategory'}</button>
                                            </form>
                                        </div>
                                    </div>
                                </div>
                            )}
                        </div>
                    )}

                    {/* Commission Rules Section */}
                    {activeSection === 'commissions' && (
                        <div className="space-y-6">
                            {conflictWarning && (
                                <div className="bg-[#DC2626]/10 border border-[#DC2626]/30 text-[#DC2626] text-xs p-4 rounded-2xl flex items-center justify-between">
                                    <div className="flex items-center gap-2">
                                        <ShieldAlert className="w-4 h-4 flex-shrink-0"/>
                                        <span className="font-bold">{conflictWarning}</span>
                                    </div>
                                    <button onClick={() => setConflictWarning('')} className="text-[#DC2626] font-bold text-xs"><X className="w-4 h-4"/></button>
                                </div>
                            )}

                            <div className="grid grid-cols-1 lg:grid-cols-3 gap-8">
                                <div className="lg:col-span-2 space-y-4">
                                    <div className="flex items-center justify-between">
                                        <h1 className="text-xl font-extrabold text-[#1C1917]">Commission Tier Rules & Overrides</h1>
                                        <button onClick={() => handleRunLivePreview()} className="bg-white border border-[#EAB308] text-[#EAB308] hover:bg-[#FEFCE8] font-bold text-xs px-3.5 py-2 rounded-xl cursor-pointer">
                                            Live Calculation Preview
                                        </button>
                                    </div>

                                    <div className="space-y-3">
                                        {sectionDataLoading ? <AdminSectionFallback /> : commissionRules.filter((r) => r.isActive !== false && r.status === 'ACTIVE' && r.scope === 'GLOBAL').length === 0 ? (
                                            <div className="bg-white border border-[#E7E0D8] rounded-2xl p-5 flex items-center justify-between shadow-sm">
                                                <div>
                                                    <div className="flex items-center gap-2">
                                                        <h3 className="font-bold text-[#1C1917] text-sm">Company Commission</h3>
                                                        <span className="bg-[#FAF6F0] text-[#78716C] text-[9px] font-bold px-2 py-0.5 rounded-full border border-[#E7E0D8]">
                                                            Scope: GLOBAL
                                                        </span>
                                                    </div>
                                                    <p className="text-[#78716C] text-xs mt-1">Company receives 25% of eligible worker service earnings (system default).</p>
                                                </div>
                                                <div className="text-right">
                                                    <span className="text-xl font-black text-[#1C1917]">25.0%</span>
                                                    <span className="block text-[10px] text-[#A8A29E]">Company Cut</span>
                                                </div>
                                            </div>
                                        ) : (
                                            commissionRules
                                                .filter((r) => r.isActive !== false && r.status === 'ACTIVE' && r.scope === 'GLOBAL')
                                                .map((rule) => (
                                                <div key={rule._id} className="bg-white border border-[#E7E0D8] rounded-2xl p-5 flex items-center justify-between shadow-sm">
                                                    <div>
                                                        <div className="flex items-center gap-2">
                                                            <h3 className="font-bold text-[#1C1917] text-sm">{rule.name}</h3>
                                                            <span className={`text-[9px] font-bold px-2 py-0.5 rounded-full border ${rule.scope === 'WORKER' ? 'bg-[#F0FDF4] text-[#16A34A] border-[#86EFAC]' : rule.scope === 'CATEGORY' ? 'bg-[#FEFCE8] text-[#EAB308] border-[#FEF08A]' : 'bg-[#FAF6F0] text-[#78716C] border-[#E7E0D8]'}`}>
                                                                Scope: {rule.scope}
                                                            </span>
                                                            <span className="bg-[#FAF6F0] text-[#78716C] text-[9px] font-bold px-2 py-0.5 rounded-full border border-[#E7E0D8]">
                                                                Priority: P{rule.priority}
                                                            </span>
                                                        </div>
                                                        <p className="text-[#78716C] text-xs mt-1">
                                                            {rule.scope === 'WORKER' ? `Worker: ${rule.workerId?.name || 'Assigned Worker'}` : rule.scope === 'CATEGORY' ? `Category: ${rule.serviceCategoryId?.name || 'Category'}` : 'System-wide Global Default'}
                                                        </p>
                                                    </div>
                                                    <div className="text-right">
                                                        <span className="text-xl font-black text-[#1C1917]">{(rule.percentageBps / 100).toFixed(1)}%</span>
                                                        <span className="block text-[10px] text-[#A8A29E]">Platform Cut</span>
                                                    </div>
                                                    <div className="flex items-center gap-2">
                                                        <button
                                                            type="button"
                                                            onClick={() => openEditCommissionRule(rule)}
                                                            className="border border-[#E7E0D8] bg-white text-[#44403C] font-bold text-[10px] px-3 py-2 rounded-lg hover:border-[#EAB308]"
                                                        >
                                                            Edit Rule
                                                        </button>
                                                        {rule.isActive !== false && (
                                                            <button
                                                                type="button"
                                                                onClick={() => setRemoveCommissionRule(rule)}
                                                                className="border border-[#FCA5A5] bg-[#FEF2F2] text-[#DC2626] font-bold text-[10px] px-3 py-2 rounded-lg"
                                                            >
                                                                Deactivate
                                                            </button>
                                                        )}
                                                    </div>
                                                </div>
                                            ))
                                        )}
                                    </div>
                                </div>

                                <form onSubmit={handleCreateCommissionRule} className="bg-white border border-[#E7E0D8] rounded-3xl p-6 space-y-4 shadow-sm">
                                    <h3 className="font-bold text-[#1C1917] text-sm pb-2 border-b border-[#E7E0D8]">Create Commission Rule</h3>
                                    
                                    <div className="space-y-3">
                                        <div>
                                            <label className="block text-[10px] font-semibold text-[#44403C] uppercase tracking-wider mb-1">Rule Scope</label>
                                            <div className="grid grid-cols-3 gap-1 bg-[#FAF6F0] p-1 rounded-xl border border-[#E7E0D8] text-[10px] font-bold">
                                                {['GLOBAL', 'CATEGORY', 'WORKER'].map((s) => (
                                                    <button
                                                        type="button" key={s}
                                                        onClick={() => {
                                                            setRuleScope(s);
                                                            // Scope-aware priority defaults to avoid seeded-rule conflicts
                                                            if (s === 'WORKER')    setRulePriority(1);
                                                            else if (s === 'CATEGORY') setRulePriority(2);
                                                            else setRulePriority(4); // GLOBAL seeded rule uses 3
                                                            setConflictWarning('');
                                                        }}
                                                        className={`py-1.5 rounded-lg cursor-pointer ${ruleScope === s ? 'bg-[#EAB308] text-white' : 'text-[#78716C]'}`}
                                                    >
                                                        {s}
                                                    </button>
                                                ))}
                                            </div>
                                            <p className="text-[9px] text-[#A8A29E] mt-1">
                                                Lower priority number = higher precedence. WORKER(1) &gt; CATEGORY(2) &gt; GLOBAL(3+). Seeded global rule uses P3.
                                            </p>
                                        </div>

                                        <div>
                                            <label className="block text-[10px] font-semibold text-[#44403C] uppercase tracking-wider mb-1">Rule Name</label>
                                            <input type="text" value={ruleName} onChange={(e) => setRuleName(e.target.value)} placeholder="e.g. Senior Care Override" className="w-full bg-[#FAF6F0] border border-[#E7E0D8] rounded-xl py-2 px-3 text-[#1C1917] text-xs outline-none" required/>
                                        </div>

                                        {ruleScope === 'CATEGORY' && (
                                            <div>
                                                <label className="block text-[10px] font-semibold text-[#44403C] uppercase tracking-wider mb-1">Target Category</label>
                                                <select value={ruleCatId} onChange={(e) => setRuleCatId(e.target.value)} className="w-full bg-[#FAF6F0] border border-[#E7E0D8] rounded-xl py-2 px-3 text-[#1C1917] text-xs outline-none" required>
                                                    <option value="">Select Category</option>
                                                    {categories.map(c => <option key={c._id} value={c._id}>{c.name}</option>)}
                                                </select>
                                            </div>
                                        )}

                                        <div className="grid grid-cols-2 gap-3">
                                            <div>
                                                <label className="block text-[10px] font-semibold text-[#44403C] uppercase tracking-wider mb-1">Commission (%)</label>
                                                <input type="number" step="0.1" value={rulePercent} onChange={(e) => setRulePercent(Number(e.target.value))} className="w-full bg-[#FAF6F0] border border-[#E7E0D8] rounded-xl py-2 px-3 text-[#1C1917] text-xs outline-none" required/>
                                            </div>
                                            <div>
                                                <label className="block text-[10px] font-semibold text-[#44403C] uppercase tracking-wider mb-1">Priority (1-5)</label>
                                                <input type="number" min="1" max="5" value={rulePriority} onChange={(e) => setRulePriority(Number(e.target.value))} className="w-full bg-[#FAF6F0] border border-[#E7E0D8] rounded-xl py-2 px-3 text-[#1C1917] text-xs outline-none" required/>
                                            </div>
                                        </div>

                                        <div className="grid grid-cols-2 gap-3">
                                            <div>
                                                <label className="block text-[10px] font-semibold text-[#44403C] uppercase tracking-wider mb-1">Min Cap (₹)</label>
                                                <input type="number" value={ruleMinCapRupees} onChange={(e) => setRuleMinCapRupees(Number(e.target.value))} className="w-full bg-[#FAF6F0] border border-[#E7E0D8] rounded-xl py-2 px-3 text-[#1C1917] text-xs outline-none"/>
                                            </div>
                                            <div>
                                                <label className="block text-[10px] font-semibold text-[#44403C] uppercase tracking-wider mb-1">Max Cap (₹)</label>
                                                <input type="number" value={ruleMaxCapRupees} onChange={(e) => setRuleMaxCapRupees(e.target.value)} placeholder="No Max" className="w-full bg-[#FAF6F0] border border-[#E7E0D8] rounded-xl py-2 px-3 text-[#1C1917] text-xs outline-none"/>
                                            </div>
                                        </div>

                                        <button type="submit" className="w-full btn-primary-gradient font-bold text-xs py-2.5 rounded-xl cursor-pointer mt-2">
                                            Save Commission Rule
                                        </button>
                                    </div>
                                </form>
                            </div>

                            {/* Live Calculation Preview Modal */}
                            {previewModalOpen && (
                                <div className="bg-white border border-[#E7E0D8] rounded-3xl p-6 space-y-4 shadow-md">
                                    <div className="flex items-center justify-between border-b border-[#E7E0D8] pb-3">
                                        <h3 className="font-bold text-[#1C1917] text-sm">Live Backend Calculation Preview</h3>
                                        <button onClick={() => setPreviewModalOpen(false)} className="text-[#78716C] hover:text-[#1C1917] cursor-pointer"><X className="w-4 h-4"/></button>
                                    </div>

                                    <div className="flex items-center gap-3">
                                        <label className="text-xs font-semibold text-[#44403C]">Custom Sample Amount (₹):</label>
                                        <input type="number" value={previewCustomRupees} onChange={(e) => setPreviewCustomRupees(Number(e.target.value))} className="bg-[#FAF6F0] border border-[#E7E0D8] rounded-xl py-1.5 px-3 text-xs w-32 outline-none"/>
                                        <button onClick={() => handleRunLivePreview([100, 500, 1000, 2500, previewCustomRupees])} className="btn-primary-gradient text-xs font-bold py-1.5 px-3 rounded-xl cursor-pointer">
                                            Recalculate
                                        </button>
                                    </div>

                                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 pt-2">
                                        {previewResults.map((p, idx) => (
                                            <div key={idx} className="bg-[#FAF6F0] border border-[#E7E0D8] rounded-2xl p-4 space-y-1.5">
                                                <div className="text-xs font-extrabold text-[#1C1917]">Base: ₹{p.sampleRupees}</div>
                                                <div className="text-[11px] text-[#DC2626] font-semibold">Commission: ₹{p.commissionRupees}</div>
                                                <div className="text-[11px] text-[#16A34A] font-semibold">Worker Earning: ₹{p.workerEarningRupees}</div>
                                            </div>
                                        ))}
                                    </div>
                                </div>
                            )}
                        </div>
                    )}

                    {/* Platform Ledger Section */}
                    {activeSection === 'ledger' && (
                        <div className="space-y-6">
                            <div className="flex items-center justify-between">
                                <h1 className="text-xl font-extrabold text-[#1C1917]">Double-Entry Platform Ledger</h1>
                                <button onClick={async () => {
                                    try {
                                        const res = await api.post('/admin/ledger/reconcile-all');
                                        if (res.data.success) {
                                            setSuccess('All worker wallets reconciled and verified successfully.');
                                            fetchLedgerData();
                                        }
                                    } catch (err) {
                                        setError('Reconciliation sweep failed.');
                                    }
                                }} className="bg-white border border-[#EAB308] text-[#EAB308] hover:bg-[#FEFCE8] font-bold text-xs px-3.5 py-2 rounded-xl cursor-pointer">
                                    Reconcile All Wallets
                                </button>
                            </div>

                            {/* Accounts Grid */}
                            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                                {sectionDataLoading ? <AdminSectionFallback /> : ledgerAccounts.map((acc) => (
                                    <div key={acc._id} className="bg-white border border-[#E7E0D8] rounded-2xl p-5 shadow-sm space-y-2">
                                        <div className="flex justify-between items-start">
                                            <div>
                                                <span className="text-[10px] text-[#A8A29E] font-bold uppercase tracking-wider">{acc.accountType}</span>
                                                <h4 className="font-extrabold text-[#1C1917] text-sm mt-0.5">{acc.name}</h4>
                                            </div>
                                            <span className="bg-[#FAF6F0] text-[#78716C] text-[10px] font-bold px-2 py-0.5 rounded-full border border-[#E7E0D8]">
                                                {acc.normalBalance}
                                            </span>
                                        </div>
                                        <div className="pt-2 flex justify-between items-baseline border-t border-[#F5EFE6]">
                                            <span className="text-xs text-[#78716C]">Balance:</span>
                                            <span className="text-base font-black text-[#1C1917]">₹{(acc.cachedBalancePaise / 100).toFixed(2)}</span>
                                        </div>
                                    </div>
                                ))}
                            </div>

                            {/* Transactions Table */}
                            <div className="bg-white border border-[#E7E0D8] rounded-3xl p-6 shadow-sm space-y-4">
                                <h3 className="font-bold text-[#1C1917] text-sm">Ledger Journal Entries</h3>
                                {ledgerTransactions.length === 0 ? (
                                    <p className="text-xs text-[#78716C]">No journal entries posted yet.</p>
                                ) : (
                                    <div className="overflow-x-auto">
                                        <table className="w-full text-left border-collapse">
                                            <thead>
                                                <tr className="border-b border-[#E7E0D8] text-[10px] font-bold text-[#A8A29E] uppercase tracking-wider">
                                                    <th className="py-2.5 px-4">Txn Number</th>
                                                    <th className="py-2.5 px-4">Event</th>
                                                    <th className="py-2.5 px-4">Type</th>
                                                    <th className="py-2.5 px-4">Status</th>
                                                    <th className="py-2.5 px-4">Amount</th>
                                                    <th className="py-2.5 px-4 text-right">Actions</th>
                                                </tr>
                                            </thead>
                                            <tbody>
                                                {ledgerTransactions.map((tx) => (
                                                    <tr key={tx._id} className="border-b border-[#F5EFE6] text-xs font-semibold hover:bg-[#FAF6F0]/50">
                                                        <td className="py-3 px-4 font-mono text-[#1C1917]">{tx.transactionNumber}</td>
                                                        <td className="py-3 px-4 text-[#78716C]">{tx.businessEvent}</td>
                                                        <td className="py-3 px-4">
                                                            <span className="bg-[#FAF6F0] text-[#78716C] text-[10px] font-bold px-2 py-0.5 rounded-full border border-[#E7E0D8]">
                                                                {tx.transactionType}
                                                            </span>
                                                        </td>
                                                        <td className="py-3 px-4">
                                                            <span className={`inline-block text-[10px] font-bold px-2 py-0.5 rounded-full ${tx.status === 'POSTED' ? 'bg-[#F0FDF4] text-[#16A34A]' : tx.status === 'REVERSED' ? 'bg-[#FEF2F2] text-[#DC2626]' : 'bg-[#FEFCE8] text-[#EAB308]'}`}>
                                                                {tx.status}
                                                            </span>
                                                        </td>
                                                        <td className="py-3 px-4 font-bold text-[#1C1917]">₹{(tx.totalDebitPaise / 100).toFixed(2)}</td>
                                                        <td className="py-3 px-4 text-right">
                                                            {tx.status === 'POSTED' && (
                                                                <button onClick={async () => {
                                                                    const reason = prompt('Please enter a reason for this corrective reversal:');
                                                                    if (!reason) return;
                                                                    try {
                                                                        const res = await api.post(`/admin/ledger/reverse/${tx._id}`, { reason });
                                                                        if (res.data.success) {
                                                                            setSuccess('Transaction reversed successfully.');
                                                                            fetchLedgerData();
                                                                        }
                                                                    } catch (err) {
                                                                        setError(err.response?.data?.message || 'Failed to reverse transaction.');
                                                                    }
                                                                }} className="bg-[#DC2626] hover:bg-[#DC2626]/90 text-white font-bold text-[10px] px-3 py-1.5 rounded-lg cursor-pointer">
                                                                    Reverse
                                                                </button>
                                                            )}
                                                        </td>
                                                    </tr>
                                                ))}
                                            </tbody>
                                        </table>
                                    </div>
                                )}
                            </div>
                        </div>
                    )}

                    {/* Payout Approvals Section */}
                    {activeSection === 'payouts' && (
                        <div className="space-y-6">
                            <h1 className="text-xl font-extrabold text-[#1C1917]">Worker Payout Requests</h1>

                            <div className="space-y-3">
                                <h2 className="text-sm font-extrabold text-[#1C1917]">Payout Account Verification</h2>
                                {payoutAccounts.filter((account) => ['PENDING', 'UNDER_REVIEW', 'REQUIRES_UPDATE'].includes(account.verificationStatus)).length === 0 ? (
                                    <div className="bg-white border border-[#E7E0D8] rounded-2xl p-5 text-center text-[#78716C] text-xs">No payout accounts awaiting verification.</div>
                                ) : (
                                    payoutAccounts.filter((account) => ['PENDING', 'UNDER_REVIEW', 'REQUIRES_UPDATE'].includes(account.verificationStatus)).map((account) => (
                                        <div key={account.id} className="grid grid-cols-5 items-center gap-3 rounded-2xl border border-[#E7E0D8] bg-white px-5 py-4 text-xs">
                                            <div>
                                                <div className="font-bold text-[#1C1917]">{account.workerName || 'Worker'}</div>
                                                <div className="text-[10px] text-[#A8A29E] break-all">{account.workerId}</div>
                                            </div>
                                            <span className="font-semibold text-[#44403C]">{account.accountType === 'VPA' ? 'UPI' : 'Bank Transfer'}</span>
                                            <span className="text-[#78716C]">{account.accountType === 'VPA' ? account.vpaMasked : `•••• ${account.accountNumberLast4}${account.ifscMasked ? ` · ${account.ifscMasked}` : ''}`}</span>
                                            <span className="text-[10px] font-bold text-[#D97706]">{account.verificationStatus}</span>
                                            <div className="flex justify-end gap-2">
                                                <button onClick={() => handleProcessPayoutAccount(account.id, 'approve')} className="bg-[#16A34A] text-white font-bold text-[10px] px-3 py-1.5 rounded-lg">Approve</button>
                                                <button onClick={() => { setPayoutAccountReason(''); setPayoutAccountActionModal({ accountId: account.id }); }} className="bg-[#DC2626] text-white font-bold text-[10px] px-3 py-1.5 rounded-lg">Reject</button>
                                            </div>
                                        </div>
                                    ))
                                )}
                            </div>

                            {(() => {
                                const payoutStatusCounts = getPayoutStatusCounts(payoutRequests);
                                const filteredPayoutRequests = filterPayoutsByStatus(payoutRequests, payoutStatusFilter);
                                return (
                            <>
                            <div className="flex flex-wrap gap-2" role="tablist" aria-label="Payout status filters">
                                {PAYOUT_STATUS_FILTERS.map((tab) => (
                                    <button
                                        key={tab.key}
                                        type="button"
                                        role="tab"
                                        aria-selected={payoutStatusFilter === tab.key}
                                        onClick={() => setPayoutStatusFilter(tab.key)}
                                        className={`rounded-xl border px-3 py-2 text-xs font-bold transition-colors ${payoutStatusFilter === tab.key
                                            ? 'border-[#EA580C] bg-[#EA580C] text-white'
                                            : 'border-[#E7E0D8] bg-white text-[#78716C] hover:border-[#EA580C] hover:text-[#EA580C]'}`}
                                    >
                                        {tab.label} <span className={`ml-1 rounded-full px-1.5 py-0.5 ${payoutStatusFilter === tab.key ? 'bg-white/20 text-white' : 'bg-[#FAF6F0] text-[#A8A29E]'}`}>{payoutStatusCounts[tab.key]}</span>
                                    </button>
                                ))}
                            </div>

                            {sectionDataLoading ? <AdminSectionFallback /> : filteredPayoutRequests.length === 0 ? (
                                <div className="bg-white border border-[#E7E0D8] rounded-3xl p-8 text-center text-[#78716C] text-sm shadow-sm">
                                    No {PAYOUT_STATUS_FILTERS.find((tab) => tab.key === payoutStatusFilter)?.label.toLowerCase()} payout requests.
                                </div>
                            ) : (
                                <div className="overflow-hidden rounded-3xl border border-[#E7E0D8] bg-white shadow-sm">
                                    <div className="grid grid-cols-5 bg-[#FAF6F0] border-b border-[#E7E0D8] px-6 py-3 text-[10px] font-bold text-[#A8A29E] uppercase tracking-wider">
                                        <span>Worker</span>
                                        <span>Amount</span>
                                        <span>Bank / UPI ID</span>
                                        <span>Status</span>
                                        <span className="text-right">Actions</span>
                                    </div>
                                    {filteredPayoutRequests.map((req) => (
                                        (() => {
                                            const accountId = String(req.payoutAccountId || '');
                                            const associatedAccount = payoutAccounts.find((account) => String(account.id) === accountId);
                                            const workerId = String(req.workerId?._id || req.workerId?.id || req.workerId || req.userId?._id || req.userId?.id || req.userId || '');
                                            const accountEligible = associatedAccount
                                                && String(associatedAccount.workerId) === workerId
                                                && associatedAccount.status === 'ACTIVE'
                                                && associatedAccount.verificationStatus === 'VERIFIED'
                                                && associatedAccount.validationStatus === 'VALID';
                                            return (
                                                <div key={req._id} className="grid grid-cols-5 items-center px-6 py-4 border-b border-[#E7E0D8] text-xs font-semibold">
                                                    <span className="text-[#1C1917]">{req.workerId?.name || req.userId?.name || 'Worker'}</span>
                                                    <span className="text-[#16A34A] font-bold">₹{(((req.amount || req.amountPaise || 0)) / 100).toFixed(2)}</span>
                                                    <span className="text-[#78716C]">
                                                        {associatedAccount
                                                            ? `${associatedAccount.accountType === 'VPA' ? associatedAccount.vpaMasked : `•••• ${associatedAccount.accountNumberLast4}`} · ${accountEligible ? 'Verified' : 'Not eligible'}`
                                                            : 'Associated account unavailable'}
                                                    </span>
                                                    <div className="flex flex-col gap-1">
                                                        <span className={`inline-block text-[10px] font-bold px-2 py-0.5 rounded-full w-max ${
                                                            (req.displayStatus || '') === 'Paid'
                                                                ? 'bg-[#DCFCE7] text-[#16A34A]'
                                                                : ['FAILED', 'REJECTED', 'REVERSED', 'CANCELLED'].includes(req.status)
                                                                    ? 'bg-[#FEE2E2] text-[#DC2626]'
                                                                    : 'bg-[#FEFCE8] text-[#B45309]'
                                                        }`}>
                                                            {req.displayStatus || (req.status === 'PROCESSED' ? (req.transferConfirmed ? 'Paid' : 'Processed – Awaiting Payment Confirmation') : req.status)}
                                                        </span>
                                                        {(req.utr || req.transferReference) && (
                                                            <span className="text-[10px] text-[#78716C] font-mono">
                                                                Ref/UTR: {req.utr || req.transferReference}
                                                            </span>
                                                        )}
                                                    </div>
                                                    <div className="flex justify-end gap-2">
                                                        {['REQUESTED', 'UNDER_REVIEW', 'PENDING'].includes(req.status) && <button onClick={() => handleProcessPayout(req._id, 'approve')} className="bg-[#16A34A] text-white font-bold text-[10px] px-3 py-1.5 rounded-lg cursor-pointer">Approve</button>}
                                                        {['REQUESTED', 'UNDER_REVIEW', 'PENDING', 'APPROVED', 'RESERVED'].includes(req.status) && <button onClick={() => { setPayoutReason(''); setPayoutActionModal({ payoutId: req._id, action: 'reject' }); }} className="bg-[#DC2626] text-white font-bold text-[10px] px-3 py-1.5 rounded-lg cursor-pointer">Reject</button>}
                                                        {['APPROVED', 'RESERVED'].includes(req.status) && <button disabled={!accountEligible} title={accountEligible ? 'Mark this payout paid' : 'Associated payout account is pending, invalid, inactive, or mismatched'} onClick={() => { setPayoutTransferRef(''); setPayoutConfirmChecked(false); setPayoutActionModal({ payoutId: req._id, action: 'mark-paid' }); }} className="bg-[#EAB308] text-white font-bold text-[10px] px-3 py-1.5 rounded-lg cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed">Mark Paid</button>}
                                                        {req.status === 'PROCESSED' && !req.transferConfirmed && (
                                                            <button
                                                                disabled={!accountEligible}
                                                                title={accountEligible ? 'Confirm bank/UPI transfer with UTR' : 'Associated payout account is pending, invalid, inactive, or mismatched'}
                                                                onClick={() => { setPayoutTransferRef(''); setPayoutConfirmChecked(false); setPayoutActionModal({ payoutId: req._id, action: 'confirm-payment' }); }}
                                                                className="bg-[#16A34A] text-white font-bold text-[10px] px-3 py-1.5 rounded-lg cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
                                                            >
                                                                Confirm Payment / Mark as Paid
                                                            </button>
                                                        )}
                                                    </div>
                                                </div>
                                            );
                                        })()
                                    ))}
                                </div>
                            )}
                            </>
                                );
                            })()}
                        </div>
                    )}

                    {/* Bookings & Live Field Tracking Panels */}
                    {activeSection === 'bookings' && <Suspense fallback={<AdminSectionFallback />}><AdminBookingsPanel /></Suspense>}
                    {activeSection === 'live-tracking' && <Suspense fallback={<AdminSectionFallback />}><AdminLiveTrackingPanel /></Suspense>}

                    {/* Audit Logs Section */}
                    {activeSection === 'reviews' && <Suspense fallback={<AdminSectionFallback />}><AdminReviewsPanel /></Suspense>}
                    {activeSection === 'support' && <Suspense fallback={<AdminSectionFallback />}><AdminSupportPanel /></Suspense>}
                    {activeSection === 'chat-moderation' && <Suspense fallback={<AdminSectionFallback />}><AdminChatModerationPanel /></Suspense>}
                    {activeSection === 'companies' && <Suspense fallback={<AdminSectionFallback />}><AdminCompanies /></Suspense>}


                    {/* User Management Section */}
                    {activeSection === 'users-mgmt' && (
                        <div className="space-y-6">
                            <div className="flex items-center justify-between">
                                <div>
                                    <h1 className="text-xl font-extrabold text-[#1C1917]">User Management</h1>
                                    <p className="text-xs text-[#78716C] mt-0.5">Manage customers, workers, companies and admin accounts.</p>
                                </div>
                                <button onClick={fetchUsersList} className="p-2 bg-white border border-[#FEF3C7] rounded-xl hover:bg-[#FFFBEB] cursor-pointer">
                                    <RotateCw className="w-4 h-4 text-[#F97316]" />
                                </button>
                            </div>

                            {/* Role filter tabs */}
                            <div className="flex gap-2 flex-wrap">
                                {['ALL','CUSTOMER','WORKER','COMPANY','ADMIN'].map(tab => (
                                    <button
                                        key={tab}
                                        onClick={() => setUserMgmtFilter(tab)}
                                        className={`px-3 py-1.5 rounded-lg text-xs font-bold border transition-colors cursor-pointer ${
                                            userMgmtFilter === tab
                                                ? 'bg-[#EA580C] text-white border-[#EA580C]'
                                                : 'bg-white text-[#64748B] border-[#E2E8F0] hover:bg-[#FFF7ED]'
                                        }`}
                                    >{tab}</button>
                                ))}
                            </div>

                            {/* Users table */}
                            <div className="bg-white border border-[#FEF3C7] rounded-2xl overflow-hidden shadow-sm">
                                <table className="w-full text-left border-collapse">
                                    <thead>
                                        <tr className="bg-[#FFFBEB] text-[#4B5563] text-xs uppercase border-b border-[#FEF3C7]">
                                            <th className="p-4">User</th>
                                            <th className="p-4">Contact</th>
                                            <th className="p-4">Role</th>
                                            <th className="p-4">Hourly Rate (₹/Hour)</th>
                                            <th className="p-4">Status</th>
                                            <th className="p-4">Joined</th>
                                            <th className="p-4 text-right">Actions</th>
                                        </tr>
                                    </thead>
                                    <tbody className="divide-y divide-[#FEF3C7] text-sm">
                                        {managedUsers
                                            .filter(u => userMgmtFilter === 'ALL' || u.role === userMgmtFilter)
                                            .map(u => {
                                                const isMe = u._id === user?.id || u._id === user?._id;
                                                const canAct = !isMe && u.role !== 'SUPER_ADMIN';
                                                const isActive = u.status === 'ACTIVE';
                                                return (
                                                    <tr key={u._id} className="hover:bg-[#FFFBEB]/30">
                                                        <td className="p-4">
                                                            <div className="font-bold text-[#1C1917]">{u.name}</div>
                                                            {isMe && <span className="text-[9px] font-bold bg-[#EA580C] text-white px-1.5 py-0.5 rounded">YOU</span>}
                                                        </td>
                                                        <td className="p-4 text-xs">
                                                            <div>{u.email}</div>
                                                            {u.phone && <div className="text-[#9CA3AF]">{u.phone}</div>}
                                                        </td>
                                                        <td className="p-4">
                                                            <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-[#FFF7ED] text-[#C2410C] border border-[#FED7AA]">{u.role}</span>
                                                        </td>
                                                        <td className="p-4">
                                                            {u.role === 'WORKER' ? (
                                                                editingRateUserId === u._id ? (
                                                                    <div className="flex items-center gap-1.5">
                                                                        <input
                                                                            type="number"
                                                                            min="1"
                                                                            step="1"
                                                                            value={rateInput}
                                                                            onChange={(e) => setRateInput(e.target.value)}
                                                                            disabled={savingRate}
                                                                            className="w-20 px-2 py-1 text-xs border border-[#FED7AA] rounded bg-white text-[#1C1917] focus:outline-none focus:ring-1 focus:ring-[#EA580C]"
                                                                            placeholder="₹/hr"
                                                                        />
                                                                        <button
                                                                            onClick={() => handleSaveHourlyRate(u._id)}
                                                                            disabled={savingRate}
                                                                            className="px-2 py-1 text-[10px] font-bold rounded bg-[#EA580C] text-white hover:bg-[#C2410C] disabled:opacity-50"
                                                                        >
                                                                            {savingRate ? 'Saving...' : 'Save'}
                                                                        </button>
                                                                        <button
                                                                            onClick={() => {
                                                                                setEditingRateUserId(null);
                                                                                setRateInput('');
                                                                            }}
                                                                            disabled={savingRate}
                                                                            className="px-2 py-1 text-[10px] font-bold rounded border border-gray-300 text-gray-600 hover:bg-gray-50 disabled:opacity-50"
                                                                        >
                                                                            Cancel
                                                                        </button>
                                                                    </div>
                                                                ) : (
                                                                    <div className="flex items-center gap-2">
                                                                        <span className="font-semibold text-[#1C1917] text-xs">
                                                                            {typeof u.hourlyRate === 'number' && u.hourlyRate > 0
                                                                                ? `₹${(u.hourlyRate / 100).toFixed(0)}/hr`
                                                                                : '—'}
                                                                        </span>
                                                                        <button
                                                                            onClick={() => {
                                                                                setEditingRateUserId(u._id);
                                                                                setRateInput(
                                                                                    typeof u.hourlyRate === 'number' && u.hourlyRate > 0
                                                                                        ? String(u.hourlyRate / 100)
                                                                                        : ''
                                                                                );
                                                                            }}
                                                                            className="px-2 py-0.5 text-[10px] font-bold rounded border border-[#FED7AA] text-[#C2410C] hover:bg-[#FFF7ED]"
                                                                        >
                                                                            Edit
                                                                        </button>
                                                                    </div>
                                                                )
                                                            ) : (
                                                                <span className="text-xs text-[#9CA3AF]">—</span>
                                                            )}
                                                        </td>
                                                        <td className="p-4">
                                                            <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full border ${
                                                                isActive
                                                                    ? 'bg-green-50 border-green-200 text-green-700'
                                                                    : 'bg-red-50 border-red-200 text-red-700'
                                                            }`}>{u.status}</span>
                                                        </td>
                                                        <td className="p-4 text-xs text-[#9CA3AF]">
                                                            {u.createdAt ? new Date(u.createdAt).toLocaleDateString('en-IN') : '—'}
                                                        </td>
                                                        <td className="p-4 text-right space-x-2">
                                                            {canAct && (
                                                                <>
                                                                    {isActive ? (
                                                                        <button
                                                                            disabled={userActionLoading === u._id}
                                                                            onClick={async () => {
                                                                                setUserActionLoading(u._id);
                                                                                try {
                                                                                    await api.post(`/admin/users/${u._id}/disable`);
                                                                                    setManagedUsers(prev => prev.map(x => x._id === u._id ? {...x, status:'INACTIVE'} : x));
                                                                                    setSuccess(`${u.name} disabled.`);
                                                                                } catch(e) { setError(e.response?.data?.message || 'Failed.'); }
                                                                                setUserActionLoading(null);
                                                                            }}
                                                                            className="text-xs bg-yellow-50 border border-yellow-200 text-yellow-700 font-bold px-2.5 py-1 rounded-lg hover:bg-yellow-100 cursor-pointer disabled:opacity-50"
                                                                        >Disable</button>
                                                                    ) : (
                                                                        <button
                                                                            disabled={userActionLoading === u._id}
                                                                            onClick={async () => {
                                                                                setUserActionLoading(u._id);
                                                                                try {
                                                                                    await api.post(`/admin/users/${u._id}/enable`);
                                                                                    setManagedUsers(prev => prev.map(x => x._id === u._id ? {...x, status:'ACTIVE'} : x));
                                                                                    setSuccess(`${u.name} enabled.`);
                                                                                } catch(e) { setError(e.response?.data?.message || 'Failed.'); }
                                                                                setUserActionLoading(null);
                                                                            }}
                                                                            className="text-xs bg-green-50 border border-green-200 text-green-700 font-bold px-2.5 py-1 rounded-lg hover:bg-green-100 cursor-pointer disabled:opacity-50"
                                                                        >Enable</button>
                                                                    )}
                                                                    <button
                                                                        onClick={() => setUserDeleteConfirm({ id: u._id, name: u.name, email: u.email })}
                                                                        className="text-xs bg-red-50 border border-red-200 text-red-600 font-bold px-2.5 py-1 rounded-lg hover:bg-red-100 cursor-pointer"
                                                                    >Delete</button>
                                                                </>
                                                            )}
                                                        </td>
                                                    </tr>
                                                );
                                            })
                                        }
                                    </tbody>
                                </table>
                                {sectionDataLoading ? (
                                    <div className="p-8 text-center text-sm text-[#9CA3AF]" aria-busy="true">Loading users...</div>
                                ) : managedUsers.filter(u => userMgmtFilter === 'ALL' || u.role === userMgmtFilter).length === 0 && (
                                    <div className="p-8 text-center text-sm text-[#9CA3AF]">No users found for this filter.</div>
                                )}
                            </div>
                        </div>
                    )}

                </div>
            </main>

            {editingCommissionRule && (
                <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 backdrop-blur-sm px-4">
                    <form onSubmit={handleUpdateCommissionRule} className="bg-white rounded-3xl shadow-2xl max-w-sm w-full p-7 border border-[#E7E0D8] space-y-3">
                        <h2 className="font-extrabold text-[#1C1917] text-base">Edit Commission Rule</h2>
                        <input
                            value={editingCommissionRule.name || ''}
                            onChange={(e) => setEditingCommissionRule((current) => ({ ...current, name: e.target.value }))}
                            placeholder="Rule name"
                            className="w-full bg-[#FAF6F0] border border-[#E7E0D8] rounded-xl py-2 px-3 text-sm"
                            required
                        />
                        <div>
                            <label className="block text-[10px] font-bold text-[#78716C] mb-1">Commission (%)</label>
                            <input
                                type="number"
                                step="0.1"
                                min="0"
                                max="100"
                                value={editingCommissionRule.percentage}
                                onChange={(e) => setEditingCommissionRule((current) => ({ ...current, percentage: e.target.value }))}
                                className="w-full bg-[#FAF6F0] border border-[#E7E0D8] rounded-xl py-2 px-3 text-sm"
                                required
                            />
                        </div>
                        <div className="grid grid-cols-2 gap-3">
                            <div>
                                <label className="block text-[10px] font-bold text-[#78716C] mb-1">Min ₹</label>
                                <input
                                    type="number"
                                    min="0"
                                    value={editingCommissionRule.minimumCommissionRupees}
                                    onChange={(e) => setEditingCommissionRule((current) => ({ ...current, minimumCommissionRupees: e.target.value }))}
                                    className="w-full bg-[#FAF6F0] border border-[#E7E0D8] rounded-xl py-2 px-3 text-sm"
                                />
                            </div>
                            <div>
                                <label className="block text-[10px] font-bold text-[#78716C] mb-1">Max ₹</label>
                                <input
                                    type="number"
                                    min="0"
                                    value={editingCommissionRule.maximumCommissionRupees}
                                    onChange={(e) => setEditingCommissionRule((current) => ({ ...current, maximumCommissionRupees: e.target.value }))}
                                    placeholder="No max"
                                    className="w-full bg-[#FAF6F0] border border-[#E7E0D8] rounded-xl py-2 px-3 text-sm"
                                />
                            </div>
                        </div>
                        <div className="flex gap-3 pt-2">
                            <button type="button" onClick={() => setEditingCommissionRule(null)} className="flex-1 bg-[#FAF6F0] border border-[#E7E0D8] text-[#44403C] font-bold text-xs py-2.5 rounded-xl">Cancel</button>
                            <button type="submit" className="flex-1 bg-[#EAB308] text-white font-bold text-xs py-2.5 rounded-xl">Save Changes</button>
                        </div>
                    </form>
                </div>
            )}

            {removeCommissionRule && (
                <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 backdrop-blur-sm px-4">
                    <div className="bg-white rounded-3xl shadow-2xl max-w-sm w-full p-7 border border-[#E7E0D8]">
                        <h2 className="font-extrabold text-[#1C1917] text-base mb-2">Deactivate Commission Rule?</h2>
                        <p className="text-sm text-[#78716C] mb-5">
                            {removeCommissionRule.name} will be deactivated. Existing booking pricing snapshots and ledger records will remain unchanged.
                        </p>
                        <div className="flex gap-3">
                            <button onClick={() => setRemoveCommissionRule(null)} className="flex-1 bg-[#FAF6F0] border border-[#E7E0D8] text-[#44403C] font-bold text-xs py-2.5 rounded-xl">Cancel</button>
                            <button onClick={handleDeactivateCommissionRule} className="flex-1 bg-[#DC2626] text-white font-bold text-xs py-2.5 rounded-xl">Deactivate</button>
                        </div>
                    </div>
                </div>
            )}

            {payoutAccountActionModal && (
                <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 backdrop-blur-sm px-4">
                    <div className="bg-white rounded-3xl shadow-2xl max-w-sm w-full p-7 border border-[#E7E0D8]">
                        <h2 className="font-extrabold text-[#1C1917] text-base mb-4">Reject Payout Account</h2>
                        <input
                            autoFocus
                            value={payoutAccountReason}
                            onChange={(e) => setPayoutAccountReason(e.target.value)}
                            placeholder="Rejection reason (required)"
                            className="w-full bg-[#FAF6F0] border border-[#E7E0D8] rounded-xl py-2 px-3 text-sm mb-5"
                        />
                        <div className="flex gap-3">
                            <button onClick={() => setPayoutAccountActionModal(null)} className="flex-1 bg-[#FAF6F0] border border-[#E7E0D8] text-[#44403C] font-bold text-xs py-2.5 rounded-xl">Cancel</button>
                            <button
                                disabled={payoutAccountReason.trim().length < 3}
                                onClick={() => handleProcessPayoutAccount(payoutAccountActionModal.accountId, 'reject')}
                                className="flex-1 bg-[#DC2626] text-white font-bold text-xs py-2.5 rounded-xl disabled:opacity-50"
                            >Reject</button>
                        </div>
                    </div>
                </div>
            )}

            {payoutActionModal && (
                <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 backdrop-blur-sm px-4">
                    <div className="bg-white rounded-3xl shadow-2xl max-w-sm w-full p-7 border border-[#E7E0D8]">
                        <h2 className="font-extrabold text-[#1C1917] text-base mb-4">
                            {payoutActionModal.action === 'reject'
                                ? 'Reject Payout'
                                : payoutActionModal.action === 'confirm-payment'
                                    ? 'Confirm Payment / Mark as Paid'
                                    : 'Mark Payout as Paid'}
                        </h2>
                        {payoutActionModal.action === 'reject' ? (
                            <input
                                autoFocus
                                value={payoutReason}
                                onChange={(e) => setPayoutReason(e.target.value)}
                                placeholder="Rejection reason (required)"
                                className="w-full bg-[#FAF6F0] border border-[#E7E0D8] rounded-xl py-2 px-3 text-sm mb-5"
                            />
                        ) : payoutActionModal.action === 'confirm-payment' ? (
                            <>
                                <p className="text-sm text-[#78716C] mb-3">
                                    Enter the verified UTR / Bank Transfer Reference to mark this payout as Paid.
                                </p>
                                <input
                                    autoFocus
                                    value={payoutTransferRef}
                                    onChange={(e) => setPayoutTransferRef(e.target.value)}
                                    placeholder="UTR / Bank Transfer Reference (required)"
                                    className="w-full bg-[#FAF6F0] border border-[#E7E0D8] rounded-xl py-2 px-3 text-sm mb-3"
                                />
                                <label className="flex items-start gap-2 text-xs text-[#44403C] mb-5 cursor-pointer">
                                    <input
                                        type="checkbox"
                                        checked={payoutConfirmChecked}
                                        onChange={(e) => setPayoutConfirmChecked(e.target.checked)}
                                        className="mt-0.5"
                                    />
                                    <span>I confirm that the bank/UPI transfer has been completed and the UTR/reference is accurate.</span>
                                </label>
                            </>
                        ) : (
                            <>
                                <p className="text-sm text-[#78716C] mb-3">
                                    Enter the verified bank/UPI UTR or transfer reference after sending funds. Leave blank only if payment confirmation is pending.
                                </p>
                                <input
                                    autoFocus
                                    value={payoutTransferRef}
                                    onChange={(e) => setPayoutTransferRef(e.target.value)}
                                    placeholder="UTR / Transfer Reference (optional)"
                                    className="w-full bg-[#FAF6F0] border border-[#E7E0D8] rounded-xl py-2 px-3 text-sm mb-5"
                                />
                            </>
                        )}
                        <div className="flex gap-3">
                            <button onClick={() => setPayoutActionModal(null)} className="flex-1 bg-[#FAF6F0] border border-[#E7E0D8] text-[#44403C] font-bold text-xs py-2.5 rounded-xl">Cancel</button>
                            <button
                                disabled={
                                    payoutActionModal.action === 'reject'
                                        ? payoutReason.trim().length < 3
                                        : payoutActionModal.action === 'confirm-payment'
                                            ? (payoutTransferRef.trim().length < 4 || !payoutConfirmChecked)
                                            : false
                                }
                                onClick={() => handleProcessPayout(payoutActionModal.payoutId, payoutActionModal.action)}
                                className="flex-1 bg-[#EAB308] text-white font-bold text-xs py-2.5 rounded-xl disabled:opacity-50"
                            >
                                {payoutActionModal.action === 'reject' ? 'Confirm' : 'Confirm Payment'}
                            </button>
                        </div>
                    </div>
                </div>
            )}

            {/* ── Delete User Confirmation Modal ──────────────────────────── */}
            {userDeleteConfirm && (
                <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 backdrop-blur-sm px-4">
                    <div className="bg-white rounded-3xl shadow-2xl max-w-sm w-full p-7 border border-[#E7E0D8]">
                        <div className="flex items-center gap-3 mb-4">
                            <div className="w-10 h-10 rounded-2xl bg-[#FEF2F2] flex items-center justify-center flex-shrink-0">
                                <Trash2 className="w-5 h-5 text-[#EF4444]" />
                            </div>
                            <h2 className="font-extrabold text-[#1C1917] text-base">Delete User?</h2>
                        </div>
                        <p className="text-[#78716C] text-sm leading-relaxed mb-1">
                            <span className="font-bold text-[#1C1917]">{userDeleteConfirm.name}</span> ({userDeleteConfirm.email})
                        </p>
                        <p className="text-xs text-[#A8A29E] mb-6">This action cannot be undone. All sessions will be revoked immediately.</p>
                        <div className="flex gap-3">
                            <button
                                onClick={() => setUserDeleteConfirm(null)}
                                className="flex-1 bg-[#FAF6F0] border border-[#E7E0D8] text-[#44403C] font-bold text-xs py-2.5 rounded-xl hover:bg-[#F0EBE3] transition-colors cursor-pointer"
                            >Cancel</button>
                            <button
                                onClick={async () => {
                                    const { id, name } = userDeleteConfirm;
                                    setUserDeleteConfirm(null);
                                    setUserActionLoading(id);
                                    try {
                                        await api.delete(`/admin/users/${id}`);
                                        setManagedUsers(prev => prev.filter(u => u._id !== id));
                                        setSuccess(`${name} deleted successfully.`);
                                    } catch(e) {
                                        setError(e.response?.data?.message || 'Failed to delete user.');
                                    }
                                    setUserActionLoading(null);
                                }}
                                className="flex-1 bg-[#EF4444] text-white font-bold text-xs py-2.5 rounded-xl hover:bg-[#DC2626] transition-colors cursor-pointer"
                            >Delete</button>
                        </div>
                    </div>
                </div>
            )}

            {/* ── Delete Confirmation Modal ────────────────────────────────── */}
            {deleteModal.open && (
                <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 backdrop-blur-sm px-4">
                    <div className="bg-white rounded-3xl shadow-2xl max-w-sm w-full p-7 border border-[#E7E0D8] animate-in fade-in zoom-in-95 duration-150">
                        <div className="flex items-center gap-3 mb-4">
                            <div className="w-10 h-10 rounded-2xl bg-[#FEF2F2] flex items-center justify-center flex-shrink-0">
                                <Trash2 className="w-5 h-5 text-[#EF4444]" />
                            </div>
                            <h2 className="font-extrabold text-[#1C1917] text-base">Remove Service Category?</h2>
                        </div>
                        <p className="text-[#78716C] text-sm leading-relaxed mb-6">
                            Are you sure you want to remove <span className="font-bold text-[#1C1917]">{deleteModal.name}</span>?
                            <br />
                            <span className="text-xs mt-1 block text-[#A8A29E]">Existing jobs or workers using this category may be affected.</span>
                        </p>
                        <div className="flex gap-3">
                            <button
                                onClick={() => setDeleteModal({ open: false, id: null, name: '' })}
                                disabled={deletingCategory}
                                className="flex-1 bg-[#FAF6F0] border border-[#E7E0D8] text-[#44403C] font-bold text-xs py-2.5 rounded-xl hover:bg-[#F0EBE3] transition-colors disabled:opacity-50 cursor-pointer"
                            >
                                Cancel
                            </button>
                            <button
                                onClick={handleDeleteCategory}
                                disabled={deletingCategory}
                                className="flex-1 bg-[#EF4444] hover:bg-[#DC2626] text-white font-bold text-xs py-2.5 rounded-xl transition-colors disabled:opacity-70 cursor-pointer flex items-center justify-center gap-1.5"
                            >
                                {deletingCategory ? (
                                    <>
                                        <svg className="animate-spin w-3.5 h-3.5" viewBox="0 0 24 24" fill="none">
                                            <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4"/>
                                            <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v4l3-3-3-3V4a8 8 0 100 16v-4l-3 3 3 3v-4a8 8 0 01-8-8z"/>
                                        </svg>
                                        Removing...
                                    </>
                                ) : (
                                    <>
                                        <Trash2 className="w-3.5 h-3.5" />
                                        Remove Category
                                    </>
                                )}
                            </button>
                        </div>
                    </div>
                </div>
            )}

            {/* ── Toast Notification ───────────────────────────────────────── */}
            {toast.show && (
                <div className={`fixed bottom-6 right-6 z-50 flex items-center gap-3 px-5 py-3.5 rounded-2xl shadow-xl text-sm font-semibold transition-all duration-300 ${
                    toast.type === 'success'
                        ? 'bg-[#F0FDF4] text-[#16A34A] border border-[#86EFAC]'
                        : 'bg-[#FEF2F2] text-[#DC2626] border border-[#FECACA]'
                }`}>
                    {toast.type === 'success'
                        ? <Check className="w-4 h-4 flex-shrink-0" />
                        : <X className="w-4 h-4 flex-shrink-0" />
                    }
                    {toast.message}
                </div>
            )}
            {isProfileModalOpen && (
                <Suspense fallback={<div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50"><div className="rounded-xl bg-white px-6 py-4 text-sm font-semibold">Loading profile settings...</div></div>}>
                    <UserProfileModal isOpen onClose={() => setIsProfileModalOpen(false)} />
                </Suspense>
            )}
        </div>
    );
};

export default AdminDashboard;
