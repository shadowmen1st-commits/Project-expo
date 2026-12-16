process.env.NODE_ENV = 'test';

import assert from 'node:assert/strict';
import request from 'supertest';
import { startReplicaSetTestEnvironment, stopTestEnvironment, createTestApp } from './helpers/testEnvironment.js';
import User from '../src/models/User.js';
import CompanyProfile from '../src/models/CompanyProfile.js';
import WorkerProfile from '../src/models/WorkerProfile.js';
import VerificationSubmission from '../src/models/VerificationSubmission.js';
import { isWorkerFullyVerified } from '../src/utils/workerVerificationStages.js';
import { hashPassword } from '../src/utils/authUtils.js';

const createCompany = async (name, email, phone) => {
    const user = await User.create({
        name,
        email,
        phone,
        passwordHash: await hashPassword('CompanyPass123'),
        role: 'COMPANY',
        status: 'ACTIVE',
    });
    await CompanyProfile.create({
        userId: user._id,
        companyName: name,
        email,
        phone,
        address: '1 Market Road',
        city: 'Bangalore',
        state: 'Karnataka',
        pincode: '560001',
        businessType: 'Transport Agency',
        description: 'Verified test agency',
        authorizedPersonName: name,
        authorizedPersonPhone: phone,
        verificationStatus: 'VERIFIED',
    });
    return user;
};

const createSubmittedWorker = async ({ name, email, phone, companyId, driverType = 'AGENCY' }) => {
    const user = await User.create({
        name,
        email,
        phone,
        passwordHash: await hashPassword('WorkerPass123'),
        role: 'WORKER',
        status: 'ACTIVE',
    });
    const profile = await WorkerProfile.create({
        userId: user._id,
        fullName: name,
        driverType,
        companyId,
        verificationStatus: 'PENDING_APPROVAL',
        ...(driverType === 'AGENCY' ? { agencyVerificationStatus: 'PENDING' } : {}),
        superAdminVerificationStatus: 'PENDING',
        isPubliclyVisible: false,
        isOnline: false,
    });
    const submission = await VerificationSubmission.create({
        workerId: user._id,
        submissionNumber: 1,
        version: 1,
        profileSnapshot: profile.toJSON(),
        serviceSnapshot: { category: 'test' },
        documentIds: [],
        declarationAccepted: true,
        consentAccepted: true,
        status: 'PENDING_APPROVAL',
    });
    profile.latestSubmissionId = submission._id;
    await profile.save();
    return { user, profile, submission };
};

async function main() {
    await startReplicaSetTestEnvironment();
    const app = await createTestApp();

    try {
        const agencyA = await createCompany('Agency A', 'agency-a@test.local', '9998881001');
        const agencyB = await createCompany('Agency B', 'agency-b@test.local', '9998881002');
        const agencyC = await createCompany('Agency C', 'agency-c@test.local', '9998881003');
        const linkedWorker = await createSubmittedWorker({
            name: 'Agency A Worker',
            email: 'worker-a@test.local',
            phone: '9998882001',
            companyId: agencyA._id,
        });
        const otherAgencyWorker = await createSubmittedWorker({
            name: 'Agency B Worker',
            email: 'worker-b@test.local',
            phone: '9998882002',
            companyId: agencyB._id,
        });
        const rejectedWorker = await createSubmittedWorker({
            name: 'Agency A Rejected Worker',
            email: 'worker-c@test.local',
            phone: '9998882003',
            companyId: agencyA._id,
        });
        const soloWorker = await createSubmittedWorker({
            name: 'Independent Worker',
            email: 'solo-worker@test.local',
            phone: '9998882004',
            companyId: null,
            driverType: 'SOLO',
        });

        const admin = await User.create({
            name: 'Admin',
            email: 'admin@test.local',
            phone: '9998883001',
            passwordHash: await hashPassword('AdminPass123'),
            role: 'ADMIN',
            status: 'ACTIVE',
        });
        const superAdmin = await User.create({
            name: 'Super Admin',
            email: 'superadmin@test.local',
            phone: '9998883002',
            passwordHash: await hashPassword('SuperAdminPass123'),
            role: 'SUPER_ADMIN',
            status: 'ACTIVE',
        });

        const agencyAAgent = request.agent(app);
        const agencyBAgent = request.agent(app);
        const agencyCAgent = request.agent(app);
        const adminAgent = request.agent(app);
        const superAdminAgent = request.agent(app);
        await agencyAAgent.post('/api/auth/login').send({ email: agencyA.email, password: 'CompanyPass123' });
        await agencyBAgent.post('/api/auth/login').send({ email: agencyB.email, password: 'CompanyPass123' });
        await agencyCAgent.post('/api/auth/login').send({ email: agencyC.email, password: 'CompanyPass123' });
        await adminAgent.post('/api/auth/login').send({ email: admin.email, password: 'AdminPass123' });
        await superAdminAgent.post('/api/auth/login').send({ email: superAdmin.email, password: 'SuperAdminPass123' });

        assert.equal(isWorkerFullyVerified({
            driverType: 'AGENCY',
            companyId: null,
            verificationStatus: 'APPROVED',
            agencyVerificationStatus: 'APPROVED',
            superAdminVerificationStatus: 'APPROVED',
        }), false);

        const unauthenticatedList = await request(app).get('/api/v1/company/worker-verifications');
        assert.equal(unauthenticatedList.status, 401);
        const adminList = await adminAgent.get('/api/v1/company/worker-verifications');
        assert.equal(adminList.status, 403);

        const agencyAList = await agencyAAgent.get('/api/v1/company/worker-verifications');
        assert.equal(agencyAList.status, 200);
        assert.deepEqual(
            agencyAList.body.data.map((entry) => entry.worker.id).sort(),
            [linkedWorker.user._id.toString(), rejectedWorker.user._id.toString()].sort(),
        );
        assert.ok(!agencyAList.body.data.some((entry) => entry.worker.id === soloWorker.user._id.toString()));

        const agencyBList = await agencyBAgent.get('/api/v1/company/worker-verifications');
        assert.deepEqual(
            agencyBList.body.data.map((entry) => entry.worker.id),
            [otherAgencyWorker.user._id.toString()],
        );
        const emptyCompanyList = await agencyCAgent.get('/api/v1/company/worker-verifications');
        assert.equal(emptyCompanyList.status, 200);
        assert.deepEqual(emptyCompanyList.body.data, []);

        const missingReason = await agencyAAgent
            .post(`/api/v1/company/worker-verifications/${rejectedWorker.user._id}/REJECT`)
            .send({});
        assert.equal(missingReason.status, 400);

        const crossAgencyDecision = await agencyBAgent
            .post(`/api/v1/company/worker-verifications/${linkedWorker.user._id}/APPROVE`)
            .send({});
        assert.equal(crossAgencyDecision.status, 404);
        const adminDecision = await adminAgent
            .post(`/api/v1/company/worker-verifications/${linkedWorker.user._id}/APPROVE`)
            .send({});
        assert.equal(adminDecision.status, 403);

        const approval = await agencyAAgent
            .post(`/api/v1/company/worker-verifications/${linkedWorker.user._id}/APPROVE`)
            .send({ companyId: agencyB._id.toString() });
        assert.equal(approval.status, 200);
        assert.equal(approval.body.data.agencyVerificationStatus, 'APPROVED');
        assert.equal(approval.body.data.superAdminVerificationStatus, 'PENDING');

        const approvedProfile = await WorkerProfile.findById(linkedWorker.profile._id);
        assert.equal(approvedProfile.companyId.toString(), agencyA._id.toString());
        assert.equal(approvedProfile.agencyVerifiedBy.toString(), agencyA._id.toString());
        assert.equal(approvedProfile.verificationStatus, 'PENDING_APPROVAL');
        assert.equal(approvedProfile.isPubliclyVisible, false);

        const rejection = await agencyAAgent
            .post(`/api/v1/company/worker-verifications/${rejectedWorker.user._id}/REJECT`)
            .send({ reason: 'Identity document details do not match.' });
        assert.equal(rejection.status, 200);
        const rejectedProfile = await WorkerProfile.findById(rejectedWorker.profile._id);
        assert.equal(rejectedProfile.agencyVerificationStatus, 'REJECTED');
        assert.equal(rejectedProfile.agencyRejectionReason, 'Identity document details do not match.');
        assert.equal(rejectedProfile.isPubliclyVisible, false);
        const noPendingWorkers = await agencyAAgent.get('/api/v1/company/worker-verifications');
        assert.equal(noPendingWorkers.status, 200);
        assert.deepEqual(noPendingWorkers.body.data, []);

        const queue = await adminAgent.get('/api/v1/admin/worker-verifications?status=PENDING_APPROVAL');
        assert.equal(queue.status, 200);
        const queueWorkerIds = queue.body.data.map((submission) => submission.workerId._id);
        assert.ok(queueWorkerIds.includes(linkedWorker.user._id.toString()));
        assert.ok(!queueWorkerIds.includes(otherAgencyWorker.user._id.toString()));

        const prematureDecision = await adminAgent
            .post(`/api/v1/admin/worker-verifications/${otherAgencyWorker.submission._id}/approve`)
            .send({});
        assert.equal(prematureDecision.status, 409);
        assert.equal(prematureDecision.body.errorCode, 'AGENCY_APPROVAL_REQUIRED');
        const superAdminDecision = await superAdminAgent
            .post(`/api/v1/admin/worker-verifications/${otherAgencyWorker.submission._id}/approve`)
            .send({});
        assert.equal(superAdminDecision.status, 403);
        assert.equal(superAdminDecision.body.errorCode, 'FORBIDDEN');

        const finalApproval = await adminAgent
            .post(`/api/v1/admin/worker-verifications/${linkedWorker.submission._id}/approve`)
            .send({});
        assert.equal(finalApproval.status, 200, JSON.stringify(finalApproval.body));
        const fullyApprovedProfile = await WorkerProfile.findById(linkedWorker.profile._id);
        assert.equal(fullyApprovedProfile.agencyVerificationStatus, 'APPROVED');
        assert.equal(fullyApprovedProfile.superAdminVerificationStatus, 'APPROVED');
        assert.equal(fullyApprovedProfile.verificationStatus, 'APPROVED');

        console.log('AGENCY_WORKER_VERIFICATION_TESTS_PASSED');
    } finally {
        await stopTestEnvironment();
    }
}

main().catch((error) => {
    console.error(error);
    process.exitCode = 1;
});
