const REVIEWABLE_STATUSES = ['PENDING_APPROVAL', 'UNDER_REVIEW', 'SUBMITTED'];

export const getWorkerVerificationStages = (profile) => {
    const legacyApproved = profile?.verificationStatus === 'APPROVED';
    const legacyRejected = profile?.verificationStatus === 'REJECTED';
    const agencyDriver = profile?.driverType === 'AGENCY';

    return {
        agencyVerificationStatus: agencyDriver
            ? profile.agencyVerificationStatus || (legacyApproved ? 'APPROVED' : 'PENDING')
            : null,
        superAdminVerificationStatus: profile?.superAdminVerificationStatus
            || (legacyApproved ? 'APPROVED' : legacyRejected ? 'REJECTED' : 'PENDING'),
        agencyVerifiedAt: profile?.agencyVerifiedAt,
        agencyVerifiedBy: profile?.agencyVerifiedBy,
        agencyRejectionReason: profile?.agencyRejectionReason,
        superAdminVerifiedAt: profile?.superAdminVerifiedAt,
        superAdminVerifiedBy: profile?.superAdminVerifiedBy,
        superAdminRejectionReason: profile?.superAdminRejectionReason,
    };
};

export const isAwaitingSuperAdminReview = (profile) => (
    REVIEWABLE_STATUSES.includes(profile?.verificationStatus)
    && profile?.superAdminVerificationStatus !== 'APPROVED'
    && profile?.superAdminVerificationStatus !== 'REJECTED'
    && (profile?.driverType !== 'AGENCY' || profile?.agencyVerificationStatus === 'APPROVED')
);

export const isWorkerFullyVerified = (profile) => {
    if (profile?.verificationStatus !== 'APPROVED') return false;
    const stages = getWorkerVerificationStages(profile);
    return stages.superAdminVerificationStatus === 'APPROVED'
        && (profile.driverType !== 'AGENCY'
            || (Boolean(profile.companyId) && stages.agencyVerificationStatus === 'APPROVED'));
};

export const fullyVerifiedWorkerMongoFilter = () => ({
    $or: [
        {
            superAdminVerificationStatus: 'APPROVED',
            $or: [
                { driverType: { $ne: 'AGENCY' } },
                { driverType: 'AGENCY', companyId: { $type: 'objectId' }, agencyVerificationStatus: 'APPROVED' },
            ],
        },
        {
            superAdminVerificationStatus: null,
            $or: [
                { driverType: { $ne: 'AGENCY' } },
                { driverType: 'AGENCY', companyId: { $type: 'objectId' }, agencyVerificationStatus: null },
            ],
        },
    ],
});
