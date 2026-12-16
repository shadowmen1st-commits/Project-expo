process.env.NODE_ENV = 'test';

import assert from 'node:assert/strict';
import request from 'supertest';
import { startReplicaSetTestEnvironment, stopTestEnvironment, createTestApp } from './helpers/testEnvironment.js';
import User from '../src/models/User.js';
import CompanyProfile from '../src/models/CompanyProfile.js';
import WorkerProfile from '../src/models/WorkerProfile.js';
import WorkerAssignment from '../src/models/WorkerAssignment.js';
import Job from '../src/models/Job.js';
import JobApplication from '../src/models/JobApplication.js';
import Booking from '../src/models/Booking.js';
import Attendance from '../src/models/Attendance.js';
import ServiceCategory from '../src/models/ServiceCategory.js';
import VerificationDocument from '../src/models/VerificationDocument.js';
import { signAccessToken, hashPassword } from '../src/utils/authUtils.js';

const makeToken = user => signAccessToken({
    userId: user._id.toString(),
    role: user.role,
    email: user.email,
});

const createCompany = async (label, phone) => {
    const user = await User.create({
        name: label,
        email: `${label.toLowerCase().replace(/\s/g, '')}@test.local`,
        phone,
        passwordHash: await hashPassword('CompanyPass123'),
        role: 'COMPANY',
        status: 'ACTIVE',
    });
    await CompanyProfile.create({
        userId: user._id,
        companyName: label,
        email: user.email,
        phone,
        authorizedPersonName: label,
        authorizedPersonPhone: phone,
        businessType: 'Event Staffing',
        description: 'Worker management integration test company',
        address: '1 Market Road',
        city: 'Bengaluru',
        state: 'Karnataka',
        pincode: '560001',
        verificationStatus: 'VERIFIED',
    });
    return user;
};

const createWorker = async (companyId, { label, phone, verificationStatus = 'APPROVED' }) => {
    const user = await User.create({
        name: label,
        email: `${label.toLowerCase().replace(/\s/g, '')}@test.local`,
        phone,
        passwordHash: await hashPassword('WorkerPass123'),
        role: 'WORKER',
        status: 'ACTIVE',
    });
    const profile = await WorkerProfile.create({
        userId: user._id,
        fullName: label,
        phone,
        driverType: 'AGENCY',
        companyId,
        companyWorkerStatus: 'ACTIVE',
        verificationStatus,
        agencyVerificationStatus: verificationStatus === 'APPROVED' ? 'APPROVED' : 'PENDING',
        superAdminVerificationStatus: verificationStatus === 'APPROVED' ? 'APPROVED' : 'PENDING',
        isPubliclyVisible: verificationStatus === 'APPROVED',
        isOnline: verificationStatus === 'APPROVED',
    });
    return { user, profile };
};

const createJob = (companyId, label, dayOffset) => Job.create({
    companyId,
    title: label,
    description: 'Integration test job',
    category: 'Event Staffing',
    workersRequired: 1,
    location: 'Bengaluru',
    address: '1 Market Road',
    workingDate: new Date(Date.now() + dayOffset * 86400000),
    startTime: '09:00',
    endTime: '18:00',
    payRate: 10000,
    duration: '1 day',
    applicationDeadline: new Date(Date.now() + dayOffset * 86400000),
});

async function main() {
    await startReplicaSetTestEnvironment();
    const app = await createTestApp();

    try {
        const companyA = await createCompany('Company A', '9998801001');
        const companyB = await createCompany('Company B', '9998801002');
        const customer = await User.create({
            name: 'Customer',
            email: 'customer@test.local',
            phone: '9998801003',
            role: 'CUSTOMER',
            status: 'ACTIVE',
        });
        const admin = await User.create({
            name: 'Admin',
            email: 'admin@test.local',
            phone: '9998801004',
            role: 'ADMIN',
            status: 'ACTIVE',
        });
        const tokenA = makeToken(companyA);
        const tokenB = makeToken(companyB);
        const customerToken = makeToken(customer);
        const adminToken = makeToken(admin);

        const invalidRegistration = await request(app)
            .post('/api/v1/company/workers')
            .set('Authorization', `Bearer ${tokenA}`)
            .send({ name: 'Missing details' });
        assert.equal(invalidRegistration.status, 400);

        const registered = await request(app)
            .post('/api/v1/company/workers')
            .set('Authorization', `Bearer ${tokenA}`)
            .send({
                name: 'New Agency Worker',
                email: 'new-worker@test.local',
                phone: '9998802001',
                password: 'WorkerPass123',
                companyId: companyB._id.toString(),
            });
        assert.equal(registered.status, 201);
        assert.equal(registered.body.worker.verificationStatus, 'NOT_SUBMITTED');
        assert.equal(registered.body.worker.agencyVerificationStatus, 'PENDING');
        assert.equal(registered.body.worker.superAdminVerificationStatus, 'PENDING');
        assert.equal(registered.body.worker.isEligibleForAssignment, false);
        const newWorker = await User.findById(registered.body.worker._id);
        const newProfile = await WorkerProfile.findOne({ userId: newWorker._id });
        assert.equal(String(newProfile.companyId), String(companyA._id));

        const duplicate = await request(app)
            .post('/api/v1/company/workers')
            .set('Authorization', `Bearer ${tokenA}`)
            .send({
                name: 'Duplicate Worker',
                email: 'new-worker@test.local',
                phone: '9998802099',
                password: 'WorkerPass123',
            });
        assert.equal(duplicate.status, 409);

        const unapprovedJob = await createJob(companyA._id, 'Unapproved worker job', 3);
        const unapprovedAssignment = await request(app)
            .post('/api/v1/company/assignments')
            .set('Authorization', `Bearer ${tokenA}`)
            .send({ jobId: unapprovedJob._id, workerIds: [newWorker._id] });
        assert.equal(unapprovedAssignment.status, 403);
        assert.equal(unapprovedAssignment.body.errorCode, 'WORKER_VERIFICATION_REQUIRED');
        const unapprovedApplication = await JobApplication.create({
            jobId: unapprovedJob._id,
            workerId: newWorker._id,
        });
        const unapprovedSelection = await request(app)
            .patch(`/api/v1/company/applications/${unapprovedApplication._id}/select`)
            .set('Authorization', `Bearer ${tokenA}`);
        assert.equal(unapprovedSelection.status, 403);
        assert.equal((await JobApplication.findById(unapprovedApplication._id)).status, 'PENDING');

        await request(app)
            .patch(`/api/v1/company/workers/${newWorker._id}/status`)
            .set('Authorization', `Bearer ${tokenA}`)
            .send({ status: 'DISABLED' })
            .expect(200);
        const enabledUnapproved = await request(app)
            .patch(`/api/v1/company/workers/${newWorker._id}/status`)
            .set('Authorization', `Bearer ${tokenA}`)
            .send({ status: 'ACTIVE' });
        assert.equal(enabledUnapproved.status, 200);
        assert.equal(enabledUnapproved.body.isEligibleForAssignment, false);

        const fullyApprovedWorker = await createWorker(companyA._id, {
            label: 'Fully Approved Worker',
            phone: '9998802002',
        });
        const companyBWorker = await createWorker(companyB._id, {
            label: 'Company B Worker',
            phone: '9998802003',
        });
        const historicJob = await createJob(companyA._id, 'Historic job', 4);
        const firstAssignment = await request(app)
            .post('/api/v1/company/assignments')
            .set('Authorization', `Bearer ${tokenA}`)
            .send({ jobId: historicJob._id, workerIds: [fullyApprovedWorker.user._id] });
        assert.equal(firstAssignment.status, 200);

        const kycDocument = await VerificationDocument.create({
            workerId: fullyApprovedWorker.user._id,
            documentType: 'AADHAAR',
            frontFile: '/private/kyc/front.jpg',
            fileMimeType: 'image/jpeg',
            fileSize: 1024,
            verificationStatus: 'APPROVED',
        });
        const category = await ServiceCategory.create({
            name: 'Test Service',
            slug: `test-service-${Date.now()}`,
            description: 'Service used by worker management test',
        });
        const historicBooking = await Booking.create({
            bookingNumber: `WM-${Date.now()}`,
            customerId: customer._id,
            workerId: fullyApprovedWorker.user._id,
            serviceCategoryId: category._id,
            serviceAddress: '1 Market Road',
            scheduledStart: new Date(Date.now() + 5 * 86400000),
            scheduledEnd: new Date(Date.now() + 5 * 86400000 + 3600000),
            durationMinutes: 60,
            pricingType: 'HOURLY',
            baseAmount: 10000,
            platformFee: 1000,
            taxAmount: 0,
            totalAmount: 11000,
            commissionPercentage: 10,
            commissionAmount: 1000,
            workerEarning: 9000,
        });
        await Attendance.create({
            jobId: historicJob._id,
            workerId: fullyApprovedWorker.user._id,
            date: new Date(),
            startTime: '09:00',
            endTime: '18:00',
            status: 'PRESENT',
            hoursWorked: 8,
        });

        const edited = await request(app)
            .put(`/api/v1/company/workers/${fullyApprovedWorker.user._id}`)
            .set('Authorization', `Bearer ${tokenA}`)
            .send({
                name: 'Updated Worker',
                email: 'updated-worker@test.local',
                phone: '9998802012',
                companyId: companyB._id.toString(),
                role: 'ADMIN',
                verificationStatus: 'APPROVED',
                agencyVerificationStatus: 'APPROVED',
            });
        assert.equal(edited.status, 200);
        assert.equal(edited.body.worker.name, 'Updated Worker');
        const afterEditProfile = await WorkerProfile.findById(fullyApprovedWorker.profile._id);
        assert.equal(String(afterEditProfile.companyId), String(companyA._id));
        assert.equal(afterEditProfile.verificationStatus, 'APPROVED');

        const crossCompanyEdit = await request(app)
            .put(`/api/v1/company/workers/${fullyApprovedWorker.user._id}`)
            .set('Authorization', `Bearer ${tokenB}`)
            .send({ name: 'Hijacked' });
        assert.equal(crossCompanyEdit.status, 404);
        const companyACrossTenantEdit = await request(app)
            .put(`/api/v1/company/workers/${companyBWorker.user._id}`)
            .set('Authorization', `Bearer ${tokenA}`)
            .send({ name: 'Hijacked' });
        assert.equal(companyACrossTenantEdit.status, 404);
        const crossCompanyDisable = await request(app)
            .patch(`/api/v1/company/workers/${fullyApprovedWorker.user._id}/status`)
            .set('Authorization', `Bearer ${tokenB}`)
            .send({ status: 'DISABLED' });
        assert.equal(crossCompanyDisable.status, 404);

        const disabled = await request(app)
            .patch(`/api/v1/company/workers/${fullyApprovedWorker.user._id}/status`)
            .set('Authorization', `Bearer ${tokenA}`)
            .send({ status: 'DISABLED' });
        assert.equal(disabled.status, 200);
        assert.equal(disabled.body.status, 'DISABLED');
        const newJobWhileDisabled = await createJob(companyA._id, 'Disabled worker job', 6);
        const blockedAssignment = await request(app)
            .post('/api/v1/company/assignments')
            .set('Authorization', `Bearer ${tokenA}`)
            .send({ jobId: newJobWhileDisabled._id, workerIds: [fullyApprovedWorker.user._id] });
        assert.equal(blockedAssignment.status, 403);
        assert.equal(blockedAssignment.body.errorCode, 'WORKER_DISABLED');

        const selectionJob = await createJob(companyA._id, 'Disabled application job', 7);
        const application = await JobApplication.create({
            jobId: selectionJob._id,
            workerId: fullyApprovedWorker.user._id,
        });
        const blockedSelection = await request(app)
            .patch(`/api/v1/company/applications/${application._id}/select`)
            .set('Authorization', `Bearer ${tokenA}`);
        assert.equal(blockedSelection.status, 403);
        assert.equal((await JobApplication.findById(application._id)).status, 'PENDING');

        const enabled = await request(app)
            .patch(`/api/v1/company/workers/${fullyApprovedWorker.user._id}/status`)
            .set('Authorization', `Bearer ${tokenA}`)
            .send({ status: 'ACTIVE' });
        assert.equal(enabled.status, 200);
        assert.equal(enabled.body.status, 'ACTIVE');
        assert.equal(enabled.body.isEligibleForAssignment, true);
        const enabledAssignment = await request(app)
            .post('/api/v1/company/assignments')
            .set('Authorization', `Bearer ${tokenA}`)
            .send({ jobId: selectionJob._id, workerIds: [fullyApprovedWorker.user._id] });
        assert.equal(enabledAssignment.status, 200);

        const deniedCustomer = await request(app)
            .patch(`/api/v1/company/workers/${fullyApprovedWorker.user._id}/status`)
            .set('Authorization', `Bearer ${customerToken}`)
            .send({ status: 'DISABLED' });
        assert.equal(deniedCustomer.status, 403);
        const deniedAdmin = await request(app)
            .get('/api/v1/company/workers')
            .set('Authorization', `Bearer ${adminToken}`);
        assert.equal(deniedAdmin.status, 403);

        const unlinked = await request(app)
            .delete(`/api/v1/company/workers/${fullyApprovedWorker.user._id}`)
            .set('Authorization', `Bearer ${tokenA}`);
        assert.equal(unlinked.status, 200);
        const unlinkedProfile = await WorkerProfile.findById(fullyApprovedWorker.profile._id);
        assert.equal(unlinkedProfile.companyId, null);
        assert.equal(unlinkedProfile.companyWorkerStatus, 'DISABLED');
        assert.ok(await VerificationDocument.findById(kycDocument._id));
        assert.ok(await Booking.findById(historicBooking._id));
        assert.ok(await Attendance.exists({ jobId: historicJob._id, workerId: fullyApprovedWorker.user._id }));
        assert.ok(await WorkerAssignment.exists({ jobId: historicJob._id, workerId: fullyApprovedWorker.user._id }));
        const companyWorkers = await request(app)
            .get('/api/v1/company/workers')
            .set('Authorization', `Bearer ${tokenA}`);
        assert.ok(!companyWorkers.body.workers.some(worker => String(worker._id) === String(fullyApprovedWorker.user._id)));

        console.log('PASS company worker registration, profile update, tenant isolation, assignment eligibility, enable/disable, unlink, and historical record preservation');
    } finally {
        await stopTestEnvironment();
    }
}

main().catch(error => {
    console.error(error);
    process.exitCode = 1;
});
