import React, { useCallback, useEffect, useState } from 'react';
import { AlertCircle, CheckCircle2, FileText, RefreshCw, ShieldCheck, X } from 'lucide-react';
import api from '../config/api';

const statusClass = (status) => {
    if (status === 'APPROVED') return 'bg-green-50 text-green-700 border-green-200';
    if (status === 'REJECTED') return 'bg-red-50 text-red-700 border-red-200';
    return 'bg-amber-50 text-amber-700 border-amber-200';
};

export default function AgencyWorkerVerificationPanel() {
    const [items, setItems] = useState([]);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState('');
    const [actionWorkerId, setActionWorkerId] = useState('');
    const [rejectingWorker, setRejectingWorker] = useState(null);
    const [rejectionReason, setRejectionReason] = useState('');
    const [preview, setPreview] = useState(null);

    const loadWorkers = useCallback(async () => {
        setLoading(true);
        setError('');
        try {
            const response = await api.get('/company/worker-verifications');
            setItems(response.data?.data || []);
        } catch (requestError) {
            setError(requestError.response?.data?.message || 'Could not load worker verification requests.');
        } finally {
            setLoading(false);
        }
    }, []);

    useEffect(() => {
        loadWorkers();
    }, [loadWorkers]);

    useEffect(() => () => {
        if (preview?.url) URL.revokeObjectURL(preview.url);
    }, [preview]);

    const decide = async (worker, decision, reason = '') => {
        setActionWorkerId(String(worker.id));
        setError('');
        try {
            await api.post(`/company/worker-verifications/${worker.id}/${decision}`, { reason });
            setRejectingWorker(null);
            setRejectionReason('');
            await loadWorkers();
        } catch (requestError) {
            setError(requestError.response?.data?.message || 'The verification decision could not be saved.');
        } finally {
            setActionWorkerId('');
        }
    };

    const viewDocument = async (document, side) => {
        if (preview?.url) URL.revokeObjectURL(preview.url);
        setPreview({ loading: true, document, side });
        try {
            const response = await api.get(
                `/company/worker-verifications/documents/${document.id}/access?side=${side}`,
                { responseType: 'blob' },
            );
            const url = URL.createObjectURL(new Blob([response.data], {
                type: response.headers['content-type'] || 'application/octet-stream',
            }));
            setPreview({ loading: false, document, side, url, mimeType: response.headers['content-type'] });
        } catch (requestError) {
            setPreview(null);
            setError(requestError.response?.data?.message || 'The private document could not be opened.');
        }
    };

    return (
        <section className="space-y-5">
            <header className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                <div>
                    <h2 className="text-2xl font-extrabold text-[#111827]">Worker Verification</h2>
                    <p className="mt-1 text-sm text-[#4B5563]">Review workers linked to your agency before Super Admin verification.</p>
                </div>
                <button type="button" onClick={loadWorkers} disabled={loading} className="inline-flex items-center gap-2 self-start rounded-xl border border-[#FEF3C7] bg-white px-4 py-2 text-sm font-bold text-[#4B5563] disabled:opacity-50">
                    <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} /> Refresh
                </button>
            </header>

            {error && <div role="alert" className="flex items-start gap-2 rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-700"><AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />{error}</div>}
            {loading ? (
                <div className="rounded-2xl border border-[#FEF3C7] bg-white p-8 text-center text-sm text-[#6B7280]">Loading linked workers...</div>
            ) : items.length === 0 ? (
                <div className="rounded-2xl border border-[#FEF3C7] bg-white p-10 text-center">
                    <ShieldCheck className="mx-auto h-9 w-9 text-[#F97316]" />
                    <p className="mt-3 text-sm font-bold text-[#111827]">No linked Agency Drivers found.</p>
                </div>
            ) : (
                <div className="space-y-4">
                    {items.map(({ worker, documents }) => {
                        const reviewPending = worker.agencyVerificationStatus === 'PENDING'
                            && ['PENDING_APPROVAL', 'UNDER_REVIEW', 'SUBMITTED'].includes(worker.verificationStatus);
                        return (
                            <article key={worker.id} className="rounded-2xl border border-[#FEF3C7] bg-white p-5 shadow-sm">
                                <div className="flex flex-col gap-4 md:flex-row md:items-start md:justify-between">
                                    <div>
                                        <h3 className="font-extrabold text-[#111827]">{worker.name}</h3>
                                        <p className="mt-1 text-sm text-[#6B7280]">{worker.email}{worker.phone ? ` · ${worker.phone}` : ''}</p>
                                        <p className="mt-1 text-xs text-[#6B7280]">
                                            Submitted {worker.submittedAt ? new Date(worker.submittedAt).toLocaleDateString() : 'not yet'}
                                        </p>
                                    </div>
                                    <div className="flex flex-wrap gap-2">
                                        <span className={`rounded-full border px-2.5 py-1 text-xs font-bold ${statusClass(worker.agencyVerificationStatus)}`}>
                                            Agency: {worker.agencyVerificationStatus || 'PENDING'}
                                        </span>
                                        <span className={`rounded-full border px-2.5 py-1 text-xs font-bold ${statusClass(worker.superAdminVerificationStatus)}`}>
                                            Super Admin: {worker.superAdminVerificationStatus}
                                        </span>
                                    </div>
                                </div>

                                {worker.agencyRejectionReason && <p className="mt-3 text-sm text-red-700">Agency reason: {worker.agencyRejectionReason}</p>}
                                {worker.superAdminRejectionReason && <p className="mt-1 text-sm text-red-700">Super Admin reason: {worker.superAdminRejectionReason}</p>}

                                <div className="mt-4">
                                    <p className="mb-2 text-xs font-bold uppercase tracking-wide text-[#6B7280]">Submitted documents</p>
                                    {documents.length ? (
                                        <div className="flex flex-wrap gap-2">
                                            {documents.map(document => (
                                                <div key={document.id} className="flex items-center gap-2 rounded-xl border border-[#E5E7EB] bg-[#FAFAF9] px-3 py-2 text-xs">
                                                    <FileText className="h-4 w-4 text-[#F97316]" />
                                                    <span className="font-semibold">{document.documentType}</span>
                                                    <span className="text-[#6B7280]">{document.documentNumberLast4 ? `•••• ${document.documentNumberLast4}` : ''}</span>
                                                    {document.hasFront && <button type="button" onClick={() => viewDocument(document, 'front')} className="font-bold text-[#C2410C] underline">Front</button>}
                                                    {document.hasBack && <button type="button" onClick={() => viewDocument(document, 'back')} className="font-bold text-[#C2410C] underline">Back</button>}
                                                </div>
                                            ))}
                                        </div>
                                    ) : <p className="text-sm text-[#6B7280]">No documents submitted yet.</p>}
                                </div>

                                <div className="mt-5 flex flex-wrap gap-2">
                                    <button
                                        type="button"
                                        onClick={() => decide(worker, 'approve')}
                                        disabled={!reviewPending || actionWorkerId === String(worker.id)}
                                        className="inline-flex items-center gap-2 rounded-xl bg-green-600 px-4 py-2 text-sm font-bold text-white disabled:cursor-not-allowed disabled:opacity-40"
                                    >
                                        <CheckCircle2 className="h-4 w-4" /> Approve
                                    </button>
                                    <button
                                        type="button"
                                        onClick={() => { setRejectingWorker(worker); setRejectionReason(''); }}
                                        disabled={!reviewPending || actionWorkerId === String(worker.id)}
                                        className="rounded-xl border border-red-200 bg-red-50 px-4 py-2 text-sm font-bold text-red-700 disabled:cursor-not-allowed disabled:opacity-40"
                                    >
                                        Reject
                                    </button>
                                    {!reviewPending && worker.agencyVerificationStatus === 'APPROVED' && worker.verificationStatus !== 'APPROVED' && (
                                        <span className="self-center text-xs text-[#6B7280]">Awaiting final Super Admin approval.</span>
                                    )}
                                </div>
                            </article>
                        );
                    })}
                </div>
            )}

            {rejectingWorker && (
                <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
                    <div role="dialog" aria-modal="true" aria-labelledby="agency-reject-title" className="w-full max-w-lg rounded-2xl bg-white p-6 shadow-xl">
                        <div className="flex items-center justify-between">
                            <h3 id="agency-reject-title" className="text-lg font-extrabold">Reject {rejectingWorker.name}</h3>
                            <button type="button" onClick={() => setRejectingWorker(null)} aria-label="Close rejection dialog"><X className="h-5 w-5" /></button>
                        </div>
                        <label className="mt-4 block text-sm font-semibold" htmlFor="agency-rejection-reason">Reason (required)</label>
                        <textarea id="agency-rejection-reason" value={rejectionReason} onChange={event => setRejectionReason(event.target.value)} maxLength={1000} rows={4} className="mt-2 w-full rounded-xl border border-gray-300 p-3 text-sm" />
                        <div className="mt-4 flex justify-end gap-2">
                            <button type="button" onClick={() => setRejectingWorker(null)} className="rounded-xl border px-4 py-2 text-sm font-bold">Cancel</button>
                            <button type="button" onClick={() => decide(rejectingWorker, 'reject', rejectionReason)} disabled={!rejectionReason.trim() || Boolean(actionWorkerId)} className="rounded-xl bg-red-600 px-4 py-2 text-sm font-bold text-white disabled:opacity-40">Confirm rejection</button>
                        </div>
                    </div>
                </div>
            )}

            {preview && (
                <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4">
                    <div className="flex max-h-[90vh] w-full max-w-4xl flex-col rounded-2xl bg-white p-4">
                        <div className="mb-3 flex items-center justify-between">
                            <p className="font-bold">{preview.document.documentType} · {preview.side}</p>
                            <button type="button" onClick={() => setPreview(null)} aria-label="Close document preview"><X className="h-5 w-5" /></button>
                        </div>
                        {preview.loading ? <p className="p-8 text-center">Loading secure document...</p> : preview.mimeType?.startsWith('image/') ? (
                            <img src={preview.url} alt={`${preview.document.documentType} ${preview.side}`} className="max-h-[75vh] object-contain" />
                        ) : (
                            <iframe title={`${preview.document.documentType} ${preview.side}`} src={preview.url} className="h-[75vh] w-full" />
                        )}
                    </div>
                </div>
            )}
        </section>
    );
}
