process.env.NODE_ENV = 'test';
process.env.PAYMENT_PROVIDER_MODE = 'mock';
process.env.PAYOUT_PROVIDER_MODE = 'mock';

import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import request from 'supertest';
import { startReplicaSetTestEnvironment, stopTestEnvironment, createTestApp } from './helpers/testEnvironment.js';
import User from '../src/models/User.js';
import WorkerProfile from '../src/models/WorkerProfile.js';
import VerificationSubmission from '../src/models/VerificationSubmission.js';
import VerificationDocument from '../src/models/VerificationDocument.js';
import ServiceCategory from '../src/models/ServiceCategory.js';
import VerificationReviewEvent from '../src/models/VerificationReviewEvent.js';
import AuditLog from '../src/models/AuditLog.js';
import { hashPassword } from '../src/utils/authUtils.js';

let passed = 0, failed = 0;
const failures = [];

async function test(name, fn) {
    try {
        await fn();
        passed++;
        console.log(`PASS ${name}`);
    } catch (error) {
        failed++;
        failures.push(`${name}: ${error.message}`);
        console.error(`FAIL ${name}: ${error.message}`);
    }
}

async function main() {
    await startReplicaSetTestEnvironment();
    const app = await createTestApp();

    try {
        // Pre-create category
        const cat = await ServiceCategory.create({
            name: 'Driver Services',
            slug: 'driver',
            description: 'Professional driving services',
            defaultCommission: 12,
            icon: 'Car',
            isActive: true
        });

        // Setup test users: Worker, Admin, Super Admin, Customer, and Support
        const workerUser = await User.create({
            name: 'Alice Driver',
            email: 'alice@test.local',
            phone: '9998882222',
            passwordHash: await hashPassword('AlicePass123'),
            role: 'WORKER',
            status: 'ACTIVE'
        });

        const adminUser = await User.create({
            name: 'System Admin',
            email: 'admin@test.local',
            phone: '9998882221',
            passwordHash: await hashPassword('AdminPass123'),
            role: 'ADMIN',
            status: 'ACTIVE'
        });

        const superAdminUser = await User.create({
            name: 'Super Admin',
            email: 'superadmin@test.local',
            phone: '9998882224',
            passwordHash: await hashPassword('SuperAdminPass123'),
            role: 'SUPER_ADMIN',
            status: 'ACTIVE'
        });

        const customerUser = await User.create({
            name: 'Bob Customer',
            email: 'bob@test.local',
            phone: '9998882223',
            passwordHash: await hashPassword('BobPass123'),
            role: 'CUSTOMER',
            status: 'ACTIVE'
        });

        // Login agents
        const workerAgent = request.agent(app);
        await workerAgent.post('/api/auth/login').send({ email: workerUser.email, password: 'AlicePass123' });

        const adminAgent = request.agent(app);
        await adminAgent.post('/api/auth/login').send({ email: adminUser.email, password: 'AdminPass123' });

        const superAdminAgent = request.agent(app);
        await superAdminAgent.post('/api/auth/login').send({ email: superAdminUser.email, password: 'SuperAdminPass123' });

        const customerAgent = request.agent(app);
        await customerAgent.post('/api/auth/login').send({ email: customerUser.email, password: 'BobPass123' });

        // Initialize profile for worker
        const profile = new WorkerProfile({
            userId: workerUser._id,
            fullName: 'Alice Driver Legal',
            dateOfBirth: '1995-01-01',
            phone: '9998882222',
            address: '456 Drive Lane',
            city: 'Bangalore',
            state: 'Karnataka',
            postalCode: '560002',
            profilePhotoId: 'https://images.unsplash.com/photo-1544025162-d76694265947',
            primaryServiceCategoryId: cat._id,
            bio: 'Certified driver with extensive local city driving route experience.',
            yearsOfExperience: 6,
            hourlyRate: 20000,
            dailyRate: 150000,
            verificationStatus: 'DRAFT'
        });
        await profile.save();

        const pngBuffer = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00]);
        const pdfBuffer = Buffer.from('%PDF-1.4\n% test document');

        // Upload documents (Aadhaar & Driver License)
        const uploadAadhaarRes = await workerAgent.post('/api/v1/worker/verification/documents')
            .field('documentType', 'AADHAAR')
            .field('documentNumber', '111122223333')
            .attach('file', pngBuffer, 'aadhaar.png');
        assert.equal(uploadAadhaarRes.status, 201);
        const aadhaarDocId = uploadAadhaarRes.body.document.id;

        const uploadLicenseRes = await workerAgent.post('/api/v1/worker/verification/documents')
            .field('documentType', 'DRIVING_LICENSE')
            .field('documentNumber', 'KA01-2015-1234')
            .attach('file', pngBuffer, 'license.png');
        assert.equal(uploadLicenseRes.status, 201);
        const licenseDocId = uploadLicenseRes.body.document.id;

        const uploadAddressRes = await workerAgent.post('/api/v1/worker/verification/documents')
            .field('documentType', 'ADDRESS_PROOF')
            .field('documentNumber', 'ADD123456789')
            .attach('file', pngBuffer, 'address.png');
        assert.equal(uploadAddressRes.status, 201);
        const addressDocId = uploadAddressRes.body.document.id;

        const uploadPanRes = await workerAgent.post('/api/v1/worker/verification/documents')
            .field('documentType', 'PAN')
            .field('documentNumber', 'ABCDE1234F')
            .attach('file', pngBuffer, 'pan.png');
        assert.equal(uploadPanRes.status, 201);
        const panDocId = uploadPanRes.body.document.id;

        const uploadAadhaarBackRes = await workerAgent.post(`/api/v1/worker/verification/documents/${aadhaarDocId}/sides/back`)
            .attach('file', pngBuffer, 'aadhaar-back.png');
        assert.equal(uploadAadhaarBackRes.status, 200);

        const uploadOtherRes = await workerAgent.post('/api/v1/worker/verification/documents')
            .field('documentType', 'OTHER')
            .attach('file', pdfBuffer, 'supporting-document.pdf');
        assert.equal(uploadOtherRes.status, 201);
        const otherDocId = uploadOtherRes.body.document.id;

        const uploadExperienceRes = await workerAgent.post('/api/v1/worker/verification/documents')
            .field('documentType', 'EXPERIENCE_CERTIFICATE')
            .attach('file', pngBuffer, 'experience.png');
        assert.equal(uploadExperienceRes.status, 201);

        const storageBucket = new mongoose.mongo.GridFSBucket(mongoose.connection.db, { bucketName: 'verificationDocuments' });
        const historicalFileName = `history-${new mongoose.Types.ObjectId()}.png`;
        const historicalUpload = storageBucket.openUploadStream(historicalFileName, { contentType: 'image/png' });
        await new Promise((resolve, reject) => {
            historicalUpload.on('finish', resolve);
            historicalUpload.on('error', reject);
            historicalUpload.end(pngBuffer);
        });
        const historicalAadhaar = await VerificationDocument.create({
            workerId: workerUser._id,
            documentType: 'AADHAAR',
            frontFile: 'PRIVATE',
            frontFileId: historicalFileName,
            fileMimeType: 'image/png',
            fileSize: pngBuffer.length,
            storageProvider: 'LOCAL',
            verificationStatus: 'REJECTED',
            isCurrent: false,
            version: 1,
            uploadedAt: new Date(Date.now() - 2000),
        });
        const missingStorageDocument = await VerificationDocument.create({
            workerId: workerUser._id,
            documentType: 'OTHER',
            frontFile: 'PRIVATE',
            frontFileId: `missing-${new mongoose.Types.ObjectId()}.png`,
            fileMimeType: 'image/png',
            fileSize: pngBuffer.length,
            storageProvider: 'GRIDFS',
            verificationStatus: 'CHANGES_REQUIRED',
            isCurrent: false,
            version: 1,
            uploadedAt: new Date(Date.now() - 1000),
        });
        await VerificationDocument.updateOne(
            { _id: aadhaarDocId },
            { $set: { replacedDocumentId: historicalAadhaar._id, version: 2 } }
        );

        // Submit verification
        const submitRes = await workerAgent.post('/api/v1/worker/verification/submit').send({
            declarationAccepted: true,
            consentAccepted: true
        });
        assert.equal(submitRes.status, 200);
        const submissionId = submitRes.body.data.submissionId;
        const submittedRecord = await VerificationSubmission.findById(submissionId);
        assert.equal(submittedRecord.documentIds.length, 6);
        submittedRecord.documentIds = [aadhaarDocId, panDocId, addressDocId];
        await submittedRecord.save();

        const threeDocWorker = await User.create({
            name: 'Three Document Worker',
            email: 'three-doc-worker@test.local',
            phone: '9998882225',
            passwordHash: await hashPassword('ThreeDocPass123'),
            role: 'WORKER',
            status: 'ACTIVE',
        });
        const threeDocProfile = await WorkerProfile.create({
            userId: threeDocWorker._id,
            fullName: threeDocWorker.name,
            verificationStatus: 'DRAFT',
            driverType: 'SOLO',
            superAdminVerificationStatus: 'PENDING',
        });
        const threeDocAgent = request.agent(app);
        await threeDocAgent.post('/api/auth/login').send({ email: threeDocWorker.email, password: 'ThreeDocPass123' });
        const threeDocIds = [];
        for (const [documentType, documentNumber] of [
            ['AADHAAR', '444455556666'],
            ['PAN', 'FGHIJ6789K'],
            ['ADDRESS_PROOF', 'ADDR-THREE'],
        ]) {
            const upload = await threeDocAgent.post('/api/v1/worker/verification/documents')
                .field('documentType', documentType)
                .field('documentNumber', documentNumber)
                .attach('file', pngBuffer, `${documentType.toLowerCase()}.png`);
            assert.equal(upload.status, 201);
            threeDocIds.push(upload.body.document.id);
        }
        const threeDocSubmission = await VerificationSubmission.create({
            workerId: threeDocWorker._id,
            submissionNumber: 1,
            version: 1,
            profileSnapshot: { fullName: threeDocWorker.name },
            serviceSnapshot: {},
            documentIds: threeDocIds,
            declarationAccepted: true,
            consentAccepted: true,
            status: 'PENDING_APPROVAL',
        });
        threeDocProfile.verificationStatus = 'PENDING_APPROVAL';
        threeDocProfile.latestSubmissionId = threeDocSubmission._id;
        threeDocProfile.submittedAt = new Date();
        await threeDocProfile.save();

        const orphanSubmission = await VerificationSubmission.create({
            workerId: customerUser._id,
            submissionNumber: 1,
            version: 1,
            profileSnapshot: { fullName: customerUser.name },
            serviceSnapshot: {},
            documentIds: [],
            declarationAccepted: true,
            consentAccepted: true,
            status: 'PENDING_APPROVAL',
        });

        // 1. Admin lists verifications (succeeds)
        await test('admin can view verification queue', async () => {
            const res = await adminAgent.get('/api/v1/admin/worker-verifications?status=PENDING_APPROVAL');
            assert.equal(res.status, 200);
            assert.equal(res.body.success, true);
            assert.ok(res.body.data.length > 0);
            const fullWorkerEntry = res.body.data.find(entry => String(entry.workerId?._id) === String(workerUser._id));
            const threeDocEntry = res.body.data.find(entry => String(entry.workerId?._id) === String(threeDocWorker._id));
            assert.equal(fullWorkerEntry.documentIds.length, 8);
            assert.equal(fullWorkerEntry.documentIds.filter(document => document.documentType === 'AADHAAR').length, 2);
            const historicalDocumentDTO = fullWorkerEntry.documentIds.find(document => document._id === String(historicalAadhaar._id));
            const currentAadhaarDTO = fullWorkerEntry.documentIds.find(document => document._id === String(aadhaarDocId));
            assert.equal(historicalDocumentDTO.isCurrent, false);
            assert.equal(historicalDocumentDTO.verificationStatus, 'REJECTED');
            assert.equal(currentAadhaarDTO.replacedDocumentId, String(historicalAadhaar._id));
            assert.equal(threeDocEntry.documentIds.length, 3);
            assert.ok(fullWorkerEntry.documentIds.every(document => !('frontFileId' in document) && !('documentNumberEncrypted' in document)));
            assert.equal(await VerificationDocument.countDocuments({ workerId: workerUser._id }), 8);
            assert.equal((await VerificationSubmission.findById(submissionId)).documentIds.length, 3);
            assert.ok(await VerificationSubmission.exists({ _id: orphanSubmission._id }));

            for (const document of fullWorkerEntry.documentIds.filter(document => document._id !== String(missingStorageDocument._id))) {
                const preview = await adminAgent
                    .get(`/api/v1/admin/worker-verifications/documents/${document._id}/access?side=front`);
                assert.equal(preview.status, 200, `expected document ${document._id} to stream`);
            }
            const missingPreview = await adminAgent
                .get(`/api/v1/admin/worker-verifications/documents/${missingStorageDocument._id}/access?side=front`);
            assert.equal(missingPreview.status, 404);
            assert.equal(missingPreview.body.errorCode, 'DOCUMENT_FILE_MISSING');
        });

        await test('Admin streams uploaded front and back document sides through the permission-checked route', async () => {
            for (const side of ['front', 'back']) {
                const res = await adminAgent.get(`/api/v1/admin/worker-verifications/documents/${aadhaarDocId}/access?side=${side}`);
                assert.equal(res.status, 200);
                assert.equal(res.headers['content-type'], 'image/png');
                assert.equal(res.headers['cache-control'], 'private, no-store, max-age=0');
                assert.deepEqual(res.body, pngBuffer);
            }
            const document = await VerificationDocument.findById(aadhaarDocId);
            assert.ok(document.frontFileId);
            assert.ok(document.backFileId);
            assert.equal(document.storageProvider, 'GRIDFS');
        });

        await test('Admin can retrieve an uploaded PDF with its saved MIME type', async () => {
            const res = await adminAgent
                .get(`/api/v1/admin/worker-verifications/documents/${otherDocId}/access`);
            assert.equal(res.status, 200);
            assert.equal(res.headers['content-type'], 'application/pdf');
            assert.deepEqual(res.body, pdfBuffer);
        });

        await test('unauthenticated and non-admin callers cannot access admin document streams', async () => {
            const unauthenticated = await request(app)
                .get(`/api/v1/admin/worker-verifications/documents/${aadhaarDocId}/access`);
            assert.equal(unauthenticated.status, 401);

            const customer = await customerAgent
                .get(`/api/v1/admin/worker-verifications/documents/${aadhaarDocId}/access`);
            assert.equal(customer.status, 403);

            const worker = await workerAgent
                .get(`/api/v1/admin/worker-verifications/documents/${aadhaarDocId}/access`);
            assert.equal(worker.status, 403);

            const admin = await adminAgent
                .get(`/api/v1/admin/worker-verifications/documents/${aadhaarDocId}/access`);
            assert.equal(admin.status, 200);

            const adminUsingWorkerRoute = await adminAgent
                .get(`/api/v1/worker/verification/documents/${aadhaarDocId}/access`);
            assert.equal(adminUsingWorkerRoute.status, 403);

            const adminDecryption = await adminAgent.get(`/api/v1/admin/documents/view/${aadhaarDocId}`);
            assert.equal(adminDecryption.status, 200);
            const superAdminStream = await superAdminAgent
                .get(`/api/v1/admin/worker-verifications/documents/${aadhaarDocId}/access`);
            assert.equal(superAdminStream.status, 403);
            const superAdminDecryption = await superAdminAgent.get(`/api/v1/admin/documents/view/${aadhaarDocId}`);
            assert.equal(superAdminDecryption.status, 403);
        });

        await test('admin document access reports missing document and missing side', async () => {
            const missingDocument = await adminAgent
                .get(`/api/v1/admin/worker-verifications/documents/${new mongoose.Types.ObjectId()}/access`);
            assert.equal(missingDocument.status, 404);
            assert.equal(missingDocument.body.message, 'Document not found.');

            const missingBackSide = await adminAgent
                .get(`/api/v1/admin/worker-verifications/documents/${licenseDocId}/access?side=back`);
            assert.equal(missingBackSide.status, 404);
            assert.equal(missingBackSide.body.errorCode, 'DOCUMENT_FILE_REFERENCE_INVALID');

            const invalidSide = await adminAgent
                .get(`/api/v1/admin/worker-verifications/documents/${aadhaarDocId}/access?side=middle`);
            assert.equal(invalidSide.status, 400);
        });

        await test('verification queue status filter is enforced', async () => {
            const res = await adminAgent.get('/api/v1/admin/worker-verifications?status=APPROVED');
            assert.equal(res.status, 200);
            assert.equal(res.body.data.length, 0);
        });

        await test('invalid submission identifier is rejected safely', async () => {
            const res = await adminAgent.get('/api/v1/admin/worker-verifications/not-an-object-id');
            assert.equal(res.status, 400);
        });

        // 2. Customer denied listing queue
        await test('customer is blocked from listing verification queue', async () => {
            const res = await customerAgent.get('/api/v1/admin/worker-verifications');
            assert.equal(res.status, 403);
        });

        // 3. Worker denied listing queue
        await test('worker is blocked from listing verification queue', async () => {
            const res = await workerAgent.get('/api/v1/admin/worker-verifications');
            assert.equal(res.status, 403);
        });

        // 4. Detailed submission view
        await test('admin can retrieve submission detail', async () => {
            const res = await adminAgent.get(`/api/v1/admin/worker-verifications/${submissionId}`);
            assert.equal(res.status, 200);
            assert.equal(res.body.success, true);
            assert.equal(res.body.data.submission._id, submissionId);
        });

        // 5. Start review session
        await test('admin starts review session', async () => {
            const res = await adminAgent.post(`/api/v1/admin/worker-verifications/${submissionId}/start-review`);
            assert.equal(res.status, 200);
            assert.ok(res.body.data.reviewStartedAt);

            // Audit verification event
            const event = await VerificationReviewEvent.findOne({ submissionId, action: 'START_REVIEW' });
            assert.ok(event);
        });

        // 6. Approve one document
        await test('admin approves single document', async () => {
            const res = await adminAgent.post(`/api/v1/admin/worker-verifications/${submissionId}/documents/${aadhaarDocId}/approve`);
            assert.equal(res.status, 200);
            assert.equal(res.body.success, true);

            const doc = await VerificationDocument.findById(aadhaarDocId);
            assert.equal(doc.verificationStatus, 'APPROVED');
        });

        // 7. Request document changes fails without reason code
        await test('request document changes fails without reasonCode', async () => {
            const res = await adminAgent.post(`/api/v1/admin/worker-verifications/${submissionId}/documents/${licenseDocId}/request-changes`).send({
                comment: 'Please upload a clearer copy.'
            });
            assert.equal(res.status, 400);
        });

        // 8. Request document changes succeeds
        await test('request document changes succeeds with reasonCode', async () => {
            const res = await adminAgent.post(`/api/v1/admin/worker-verifications/${submissionId}/documents/${licenseDocId}/request-changes`).send({
                reasonCode: 'BLURRY_IMAGE',
                comment: 'Please upload a clearer copy.'
            });
            assert.equal(res.status, 200);

            const doc = await VerificationDocument.findById(licenseDocId);
            assert.equal(doc.verificationStatus, 'CHANGES_REQUIRED');
        });

        // 9. Reject document fails without reason code
        await test('reject document fails without reasonCode', async () => {
            const res = await adminAgent.post(`/api/v1/admin/worker-verifications/${submissionId}/documents/${licenseDocId}/reject`).send({
                comment: 'Fake document detected.'
            });
            assert.equal(res.status, 400);
        });

        // 10. Reject document succeeds
        await test('reject document succeeds with reasonCode', async () => {
            const res = await adminAgent.post(`/api/v1/admin/worker-verifications/${submissionId}/documents/${licenseDocId}/reject`).send({
                reasonCode: 'INVALID_DOCUMENT',
                comment: 'Fake document detected.'
            });
            assert.equal(res.status, 200);

            const doc = await VerificationDocument.findById(licenseDocId);
            assert.equal(doc.verificationStatus, 'REJECTED');
        });

        // 11. Final request changes fails without reason
        await test('final request changes submission fails without reasonCode', async () => {
            const res = await adminAgent.post(`/api/v1/admin/worker-verifications/${submissionId}/request-changes`).send({
                comment: 'Fix profile details.'
            });
            assert.equal(res.status, 400);
        });

        await test('Super Admin cannot make a final worker verification decision', async () => {
            const res = await superAdminAgent.post(`/api/v1/admin/worker-verifications/${submissionId}/request-changes`).send({
                reasonCode: 'INCOMPLETE_DOCUMENTS',
                comment: 'Super Admin cannot make the final worker decision.'
            });
            assert.equal(res.status, 403);
        });

        // 12. Final request changes succeeds
        await test('final request changes submission succeeds with reasonCode', async () => {
            const res = await adminAgent.post(`/api/v1/admin/worker-verifications/${submissionId}/request-changes`).send({
                reasonCode: 'INCOMPLETE_DOCUMENTS',
                comment: 'Fix profile details.'
            });
            assert.equal(res.status, 200);

            const p = await WorkerProfile.findOne({ userId: workerUser._id });
            assert.equal(p.verificationStatus, 'CHANGES_REQUIRED');
        });

        // Worker replaces rejected/changes required document
        await test('worker replaces document and resubmits profile', async () => {
            // Soft delete old document
            const delRes = await workerAgent.delete(`/api/v1/worker/verification/documents/${licenseDocId}`);
            assert.equal(delRes.status, 200);

            // Upload replacement
            const uploadRepRes = await workerAgent.post('/api/v1/worker/verification/documents')
                .field('documentType', 'DRIVING_LICENSE')
                .field('documentNumber', 'KA01-2015-1234')
                .attach('file', pngBuffer, 'license_v2.png');
            assert.equal(uploadRepRes.status, 201);
            const newLicenseDocId = uploadRepRes.body.document.id;

            // Re-submit
            const resubRes = await workerAgent.post('/api/v1/worker/verification/submit').send({
                declarationAccepted: true,
                consentAccepted: true
            });
            assert.equal(resubRes.status, 200);

            // Admin approve new document
            const newSubId = resubRes.body.data.submissionId;
            const approveDocRes = await adminAgent.post(`/api/v1/admin/worker-verifications/${newSubId}/documents/${newLicenseDocId}/approve`);
            assert.equal(approveDocRes.status, 200);

            const approveAddressRes = await adminAgent.post(`/api/v1/admin/worker-verifications/${newSubId}/documents/${addressDocId}/approve`);
            assert.equal(approveAddressRes.status, 200);

            const approveAadhaarRes = await adminAgent.post(`/api/v1/admin/worker-verifications/${newSubId}/documents/${aadhaarDocId}/approve`);
            assert.equal(approveAadhaarRes.status, 200);
            const approvePanRes = await adminAgent.post(`/api/v1/admin/worker-verifications/${newSubId}/documents/${panDocId}/approve`);
            assert.equal(approvePanRes.status, 200);
        });

        // Get new submission ID
        const activeSubRes = await adminAgent.get('/api/v1/admin/worker-verifications?status=PENDING_APPROVAL');
        const activeSubId = activeSubRes.body.data[0]._id;

        // 13. Final approval succeeds
        await test('final approval succeeds', async () => {
            const res = await adminAgent.post(`/api/v1/admin/worker-verifications/${activeSubId}/approve`);
            if (res.status !== 200) console.error('FINAL_APPROVAL_FAILED_BODY:', res.body);
            assert.equal(res.status, 200);

            const p = await WorkerProfile.findOne({ userId: workerUser._id });
            assert.equal(p.verificationStatus, 'APPROVED');
            assert.equal(p.verificationBadge, true);
        });

        // 14. A final decision cannot be replayed after approval
        await test('final approval replay is rejected', async () => {
            const res = await adminAgent.post(`/api/v1/admin/worker-verifications/${activeSubId}/approve`);
            assert.equal(res.status, 409);
        });

        await test('ADMIN can reject a final verification submission', async () => {
            const rejectedWorker = await User.create({
                name: 'Rejected Final Worker',
                email: 'rejected-final@test.local',
                phone: '9998882230',
                passwordHash: await hashPassword('RejectedPass123'),
                role: 'WORKER',
                status: 'ACTIVE',
            });
            const rejectedProfile = await WorkerProfile.create({
                userId: rejectedWorker._id,
                fullName: rejectedWorker.name,
                verificationStatus: 'PENDING_APPROVAL',
                driverType: 'SOLO',
                superAdminVerificationStatus: 'PENDING',
            });
            const rejectedSubmission = await VerificationSubmission.create({
                workerId: rejectedWorker._id,
                submissionNumber: 1,
                version: 1,
                profileSnapshot: { fullName: rejectedWorker.name },
                serviceSnapshot: { category: 'test' },
                documentIds: [],
                declarationAccepted: true,
                consentAccepted: true,
                status: 'PENDING_APPROVAL',
            });
            rejectedProfile.latestSubmissionId = rejectedSubmission._id;
            await rejectedProfile.save();

            const denied = await superAdminAgent
                .post(`/api/v1/admin/worker-verifications/${rejectedSubmission._id}/reject`)
                .send({ reasonCode: 'INVALID_IDENTITY' });
            assert.equal(denied.status, 403);

            const res = await adminAgent
                .post(`/api/v1/admin/worker-verifications/${rejectedSubmission._id}/reject`)
                .send({ reasonCode: 'INVALID_IDENTITY', comment: 'Identity could not be verified.' });
            assert.equal(res.status, 200, JSON.stringify(res.body));

            const [updatedProfile, updatedSubmission] = await Promise.all([
                WorkerProfile.findById(rejectedProfile._id),
                VerificationSubmission.findById(rejectedSubmission._id),
            ]);
            assert.equal(updatedProfile.verificationStatus, 'REJECTED');
            assert.equal(updatedProfile.superAdminVerificationStatus, 'REJECTED');
            assert.equal(updatedSubmission.status, 'REJECTED');
            assert.equal(updatedSubmission.finalReasonCode, 'INVALID_IDENTITY');
        });

        // 15. Suspension fails without reason
        await test('suspend worker fails without reason', async () => {
            const res = await adminAgent.post(`/api/v1/admin/workers/${workerUser._id}/suspend`).send({});
            assert.equal(res.status, 400);
        });

        // 16. Suspension succeeds with reason
        await test('suspend worker succeeds with reason', async () => {
            const res = await adminAgent.post(`/api/v1/admin/workers/${workerUser._id}/suspend`).send({
                reason: 'Service violation.'
            });
            assert.equal(res.status, 200);

            const p = await WorkerProfile.findOne({ userId: workerUser._id });
            assert.equal(p.verificationStatus, 'SUSPENDED');
            assert.equal(p.suspensionReason, 'Service violation.');
        });

        // 17. Restore worker succeeds
        await test('restore suspended worker succeeds', async () => {
            const denied = await superAdminAgent.post(`/api/v1/admin/workers/${workerUser._id}/restore`);
            assert.equal(denied.status, 403);
            const res = await adminAgent.post(`/api/v1/admin/workers/${workerUser._id}/restore`);
            assert.equal(res.status, 200);

            const p = await WorkerProfile.findOne({ userId: workerUser._id });
            assert.equal(p.verificationStatus, 'APPROVED');
            assert.equal(p.suspensionReason, undefined);

            const audit = await AuditLog.findOne({ action: 'ADMIN_WORKER_RESTORE', resourceId: p._id.toString() });
            assert.ok(audit);
        });

        console.log(`ADMIN_VERIFICATION_TESTS_EXECUTED=${passed + failed} PASSED=${passed} FAILED=${failed}`);
        if (failed > 0) {
            throw new Error('Admin verification integration tests failed:\n' + failures.join('\n'));
        }
    } finally {
        await stopTestEnvironment();
    }
}

main().catch(error => {
    console.error(error);
    process.exitCode = 1;
});
