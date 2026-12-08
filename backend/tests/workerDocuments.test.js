process.env.NODE_ENV = 'test';
process.env.PAYMENT_PROVIDER_MODE = 'mock';
process.env.PAYOUT_PROVIDER_MODE = 'mock';

import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { readFile } from 'node:fs/promises';
import request from 'supertest';
import { startReplicaSetTestEnvironment, stopTestEnvironment, createTestApp } from './helpers/testEnvironment.js';
import User from '../src/models/User.js';
import WorkerProfile from '../src/models/WorkerProfile.js';
import VerificationDocument from '../src/models/VerificationDocument.js';
import VerificationSubmission from '../src/models/VerificationSubmission.js';
import ServiceCategory from '../src/models/ServiceCategory.js';
import { hashPassword } from '../src/utils/authUtils.js';
import {
    clearUploadedSideSelection,
    getKycDocumentSideActions,
    getKycExpiryDaysRemaining,
    isValidCalendarDate,
    mergeUploadedDocument,
    validateKycDocumentDates,
} from '../../hyperlocal-mobile/src/utils/kycDocumentSideActions.mjs';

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
        // Setup a service category
        const cat = await ServiceCategory.create({
            name: 'Electrical Work',
            slug: 'electrical-work',
            description: 'Electrical wiring and appliance work',
            defaultCommission: 12,
            icon: 'Zap',
            isActive: true
        });

        // Worker User
        const workerUser = await User.create({
            name: 'Worker Bob',
            email: 'bob@test.local',
            phone: '9998881111',
            passwordHash: await hashPassword('BobPass123'),
            role: 'WORKER',
            status: 'ACTIVE'
        });

        // Another Worker User
        const otherWorkerUser = await User.create({
            name: 'Worker Charlie',
            email: 'charlie@test.local',
            phone: '9998881112',
            passwordHash: await hashPassword('CharliePass123'),
            role: 'WORKER',
            status: 'ACTIVE'
        });

        // Customer User
        const customerUser = await User.create({
            name: 'Customer Dave',
            email: 'dave@test.local',
            phone: '8887771111',
            passwordHash: await hashPassword('DavePass123'),
            role: 'CUSTOMER',
            status: 'ACTIVE'
        });

        // Login agents
        const bobAgent = request.agent(app);
        await bobAgent.post('/api/auth/login').send({ email: workerUser.email, password: 'BobPass123' });

        const charlieAgent = request.agent(app);
        await charlieAgent.post('/api/auth/login').send({ email: otherWorkerUser.email, password: 'CharliePass123' });

        const daveAgent = request.agent(app);
        await daveAgent.post('/api/auth/login').send({ email: customerUser.email, password: 'DavePass123' });

        // Initialize Profile
        const profile = new WorkerProfile({
            userId: workerUser._id,
            fullName: 'Worker Bob Legal',
            primaryServiceCategoryId: cat._id,
            verificationStatus: 'INCOMPLETE_PROFILE'
        });
        await profile.save();

        const pngBuffer = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00]);
        const pdfBuffer = Buffer.from([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x34, 0x0a]);
        const realJpegBuffer = await readFile(new URL('../../hyperlocal-mobile/assets/images/hero-professional.jpg', import.meta.url));

        let aadhaarDocumentId;
        // 1. Valid PNG upload
        await test('upload valid png document succeeds', async () => {
            const res = await bobAgent.post('/api/v1/worker/verification/documents')
                .field('documentType', 'AADHAAR')
                .field('documentNumber', '111122223333')
                .attach('file', pngBuffer, 'aadhaar.png');
            assert.equal(res.status, 201);
            assert.equal(res.body.success, true);
            assert.equal(res.body.document.documentType, 'AADHAAR');
            assert.equal(res.body.document.documentNumberLast4, '3333');
            aadhaarDocumentId = res.body.document.id;

            const profileRes = await bobAgent.get('/api/v1/worker/verification');
            const saved = profileRes.body.data.uploadedDocuments.find(item => item.id === aadhaarDocumentId);
            assert.equal(saved.hasFront, true);
            assert.equal(saved.hasBack, false);
            assert.equal(saved.frontFileName, 'aadhaar.png');
            const backPickerAfterFrontUpload = getKycDocumentSideActions({
                side: 'back',
                selected: true,
                hasSide: false,
                hasDocument: true,
                locked: false,
                sideBusy: false,
                uploading: false
            });
            assert.equal(backPickerAfterFrontUpload.pickerVisible, true);
            assert.equal(backPickerAfterFrontUpload.pickerLabel, 'Choose another Back photo');
            assert.equal(backPickerAfterFrontUpload.pickerDisabled, false);
            assert.equal(backPickerAfterFrontUpload.uploadDisabled, false);
        });

        await test('worker cannot update another worker document dates', async () => {
            const res = await charlieAgent.patch(`/api/v1/worker/verification/documents/${aadhaarDocumentId}`)
                .send({ expiryDate: '2030-07-05' });
            assert.equal(res.status, 404);
            assert.equal(res.body.errorCode, 'DOCUMENT_NOT_FOUND');
            const profileRes = await bobAgent.get('/api/v1/worker/verification');
            const saved = profileRes.body.data.uploadedDocuments.find(item => item.id === aadhaarDocumentId);
            assert.equal(saved.expiryDate, undefined);
        });

        await test('Aadhaar front and back uploads preserve the Back replacement action', async () => {
            const res = await bobAgent.post(`/api/v1/worker/verification/documents/${aadhaarDocumentId}/sides/back`)
                .attach('file', pngBuffer, 'aadhaar-back.png');
            assert.equal(res.status, 200);
            const doc = await VerificationDocument.findById(aadhaarDocumentId);
            assert.equal(doc.backFileMimeType, 'image/png');
            assert.equal(doc.storageProvider, 'GRIDFS');
            assert.equal(doc.metadata.backFileName, 'aadhaar-back.png');
            const bucket = new mongoose.mongo.GridFSBucket(mongoose.connection.db, { bucketName: 'verificationDocuments' });
            assert.equal((await bucket.find({ filename: doc.backFileId }).toArray()).length, 1);
            const profileRes = await bobAgent.get('/api/v1/worker/verification');
            const saved = profileRes.body.data.uploadedDocuments.find(item => item.id === aadhaarDocumentId);
            assert.equal(saved.hasFront, true);
            assert.equal(saved.hasBack, true);
            assert.equal(saved.frontFileName, 'aadhaar.png');
            assert.equal(saved.backFileName, 'aadhaar-back.png');
            const backPickerAfterBackUpload = getKycDocumentSideActions({
                side: 'back',
                selected: false,
                hasSide: saved.hasBack,
                hasDocument: true,
                locked: false,
                sideBusy: false,
                uploading: false
            });
            assert.equal(backPickerAfterBackUpload.pickerVisible, true);
            assert.equal(backPickerAfterBackUpload.pickerLabel, 'Replace Back Photo');
            assert.equal(backPickerAfterBackUpload.pickerDisabled, false);
        });

        await test('replacing one side updates its saved preview metadata without losing the other side', async () => {
            const res = await bobAgent.post(`/api/v1/worker/verification/documents/${aadhaarDocumentId}/sides/front`)
                .attach('file', pngBuffer, 'aadhaar-front-replacement.png');
            assert.equal(res.status, 200);
            const profileRes = await bobAgent.get('/api/v1/worker/verification');
            const saved = profileRes.body.data.uploadedDocuments.find(item => item.id === aadhaarDocumentId);
            assert.equal(saved.frontFileName, 'aadhaar-front-replacement.png');
            assert.equal(saved.backFileName, 'aadhaar-back.png');
            assert.equal(saved.hasFront, true);
            assert.equal(saved.hasBack, true);
            const preview = await bobAgent.get(`/api/v1/worker/verification/documents/${aadhaarDocumentId}/access?side=front`);
            assert.equal(preview.status, 200);
            assert.equal(preview.headers['content-type'], 'image/png');
        });

        await test('document sides are previewable only by the owning worker', async () => {
            const ownerPreview = await bobAgent.get(`/api/v1/worker/verification/documents/${aadhaarDocumentId}/access?side=back`);
            assert.equal(ownerPreview.status, 200);
            assert.equal(ownerPreview.headers['cache-control'], 'private, no-store, max-age=0');
            assert.equal(ownerPreview.headers['content-type'], 'image/png');
            const otherWorkerPreview = await charlieAgent.get(`/api/v1/worker/verification/documents/${aadhaarDocumentId}/access?side=back`);
            assert.equal(otherWorkerPreview.status, 403);
        });

        await test('KYC document preview survives a fresh application instance', async () => {
            const restartedApp = await createTestApp();
            const restartedAgent = request.agent(restartedApp);
            await restartedAgent.post('/api/auth/login').send({ email: workerUser.email, password: 'BobPass123' });
            const preview = await restartedAgent.get(`/api/v1/worker/verification/documents/${aadhaarDocumentId}/access?side=back`);
            assert.equal(preview.status, 200);
            assert.equal(preview.headers['content-type'], 'image/png');
        });

        let policeDocumentId;
        await test('police certificate reference and issue date are accepted without a raw-number response', async () => {
            const res = await bobAgent.post('/api/v1/worker/verification/documents')
                .field('documentType', 'POLICE_VERIFICATION')
                .field('documentNumber', 'PV-REF-2026-001')
                .field('issueDate', '2026-01-15')
                .attach('file', pngBuffer, 'police.png');
            assert.equal(res.status, 201);
            assert.equal(res.body.document.documentNumberLast4, '-001');
            assert.equal(JSON.stringify(res.body).includes('PV-REF-2026-001'), false);
            policeDocumentId = res.body.document.id;
            const profileRes = await bobAgent.get('/api/v1/worker/verification');
            const saved = profileRes.body.data.uploadedDocuments.find(item => item.id === policeDocumentId);
            assert.equal(saved.frontFileName, 'police.png');
            assert.equal(saved.hasFront, true);
            assert.equal(saved.hasBack, false);
            assert.equal(saved.issueDate, '2026-01-15T00:00:00.000Z');
            assert.equal(saved.expiryDate, undefined);
        });

        // 2. Valid PDF upload
        let addressDocId;
        await test('upload valid pdf document succeeds', async () => {
            const res = await bobAgent.post('/api/v1/worker/verification/documents')
                .field('documentType', 'ADDRESS_PROOF')
                .field('documentNumber', 'ADD123456789')
                .attach('file', pdfBuffer, 'address.pdf');
            assert.equal(res.status, 201);
            assert.equal(res.body.success, true);
            addressDocId = res.body.document.id;
        });

        await test('upload valid PAN document succeeds', async () => {
            const res = await bobAgent.post('/api/v1/worker/verification/documents')
                .field('documentType', 'PAN')
                .field('documentNumber', 'ABCDE1234F')
                .attach('file', pngBuffer, 'pan.png');
            assert.equal(res.status, 201);
            const profileRes = await bobAgent.get('/api/v1/worker/verification');
            const saved = profileRes.body.data.uploadedDocuments.find(item => item.documentType === 'PAN');
            assert.equal(saved.frontFileName, 'pan.png');
            assert.equal(saved.hasFront, true);
            assert.equal(saved.hasBack, false);
        });

        await test('optional address proof can be uploaded without an identifier', async () => {
            const res = await charlieAgent.post('/api/v1/worker/verification/documents')
                .field('documentType', 'ADDRESS_PROOF')
                .attach('file', pdfBuffer, 'address.pdf');
            assert.equal(res.status, 201);
            assert.equal(res.body.document.documentNumberLast4, undefined);
        });

        await test('optional skill certificate can be uploaded without an identifier', async () => {
            const res = await bobAgent.post('/api/v1/worker/verification/documents')
                .field('documentType', 'EXPERIENCE_CERTIFICATE')
                .attach('file', pdfBuffer, 'skills.pdf');
            assert.equal(res.status, 201);
            assert.equal(res.body.document.documentNumberLast4, undefined);
        });

        // 3. Oversized file rejected
        await test('upload oversized file fails', async () => {
            const bigBuffer = Buffer.alloc(6 * 1024 * 1024); // 6MB
            const res = await bobAgent.post('/api/v1/worker/verification/documents')
                .field('documentType', 'PAN')
                .field('documentNumber', 'ABCDE1234F')
                .attach('file', bigBuffer, 'pan.png');
            assert.equal(res.status, 400);
        });

        // 4. Executable signature/extension check fails
        await test('upload executable (.exe) fails', async () => {
            const exeBuffer = Buffer.from('MZ\0\0\0\0\0\0\0\0\0\0\0\0\0\0'); // Exe signature PE MZ
            const res = await bobAgent.post('/api/v1/worker/verification/documents')
                .field('documentType', 'PAN')
                .field('documentNumber', 'ABCDE1234F')
                .attach('file', exeBuffer, 'malicious.exe');
            assert.equal(res.status, 400);
            assert.ok(res.body.message.includes('check failed') || res.body.errorCode === 'FILE_EXTENSION_NOT_ALLOWED');
        });

        // 5. HTML files blocked
        await test('upload HTML file fails', async () => {
            const htmlBuffer = Buffer.from('<!DOCTYPE html><html></html>');
            const res = await bobAgent.post('/api/v1/worker/verification/documents')
                .field('documentType', 'PAN')
                .field('documentNumber', 'ABCDE1234F')
                .attach('file', htmlBuffer, 'malicious.html');
            assert.equal(res.status, 400);
        });

        // 6. Invalid MIME type rejected
        await test('upload invalid mime type fails', async () => {
            const res = await bobAgent.post('/api/v1/worker/verification/documents')
                .field('documentType', 'PAN')
                .field('documentNumber', 'ABCDE1234F')
                .attach('file', pngBuffer, 'aadhaar.txt'); // extension not allowed
            assert.equal(res.status, 400);
        });

        // 7. Double extension bypass check
        await test('upload double extension file fails', async () => {
            const res = await bobAgent.post('/api/v1/worker/verification/documents')
                .field('documentType', 'PAN')
                .field('documentNumber', 'ABCDE1234F')
                .attach('file', pngBuffer, 'malicious.js.png');
            assert.equal(res.status, 400);
            assert.equal(res.body.errorCode, 'FILE_RISKY_DOUBLE_EXTENSION');
        });

        // 8. Null-byte in filename rejected
        await test('upload filename with null-byte fails', async () => {
            const res = await bobAgent.post('/api/v1/worker/verification/documents')
                .field('documentType', 'PAN')
                .field('documentNumber', 'ABCDE1234F')
                .attach('file', pngBuffer, 'aadhaar\0.png');
            assert.equal(res.status, 400);
        });

        // 9. Path traversal check
        await test('upload filename with path traversal fails', async () => {
            const res = await bobAgent.post('/api/v1/worker/verification/documents')
                .field('documentType', 'PAN')
                .field('documentNumber', 'ABCDE1234F')
                .attach('file', pngBuffer, '..%2f..%2faadhaar.png');
            assert.equal(res.status, 400);
        });

        // 10. Document number masked in frontend safe DTO response
        await test('document number is masked in the response', async () => {
            const res = await bobAgent.get('/api/v1/worker/verification');
            assert.equal(res.status, 200);
            const doc = res.body.data.uploadedDocuments.find(d => d.documentType === 'AADHAAR');
            assert.equal(doc.documentNumberLast4, '3333');
            assert.equal(doc.documentNumber, undefined); // Sensitive data should not leak
        });

        // 11. Stored key not returned in API response
        await test('document storage raw key is hidden', async () => {
            const res = await bobAgent.get('/api/v1/worker/verification');
            const doc = res.body.data.uploadedDocuments.find(d => d.documentType === 'AADHAAR');
            assert.equal(doc.frontFileId, undefined);
            assert.equal(doc.storageProvider, undefined);
        });

        // 12. Owner can access their own document file stream
        await test('owner worker can download their own document file', async () => {
            const res = await bobAgent.get(`/api/v1/worker/verification/documents/${addressDocId}/access`);
            assert.equal(res.status, 200);
            assert.equal(res.headers['content-type'], 'application/pdf');
        });

        // 13. Other worker blocked from document access
        await test('other worker is denied access to document', async () => {
            const res = await charlieAgent.get(`/api/v1/worker/verification/documents/${addressDocId}/access`);
            assert.equal(res.status, 403);
            assert.equal(res.body.errorCode, 'UNAUTHORIZED');
        });

        // 14. Customer blocked from document access
        await test('customer is denied access to document', async () => {
            const res = await daveAgent.get(`/api/v1/worker/verification/documents/${addressDocId}/access`);
            assert.equal(res.status, 403);
            assert.equal(res.body.errorCode, 'UNAUTHORIZED');
        });

        // 15. Delete document is allowed in DRAFT status
        await test('soft delete document in draft succeeds', async () => {
            const res = await bobAgent.delete(`/api/v1/worker/verification/documents/${addressDocId}`);
            assert.equal(res.status, 200);
            assert.equal(res.body.success, true);

            const statusRes = await bobAgent.get('/api/v1/worker/verification');
            const activeDocs = statusRes.body.data.uploadedDocuments;
            assert.equal(activeDocs.some(d => d.id === addressDocId), false);
        });

        // 16. Cannot delete document if not owned
        await test('soft delete document not owned fails', async () => {
            // Upload to Charlie first
            const charlieProfile = new WorkerProfile({
                userId: otherWorkerUser._id,
                fullName: 'Charlie Legal',
                primaryServiceCategoryId: cat._id,
                verificationStatus: 'DRAFT'
            });
            await charlieProfile.save();

            const uploadRes = await charlieAgent.post('/api/v1/worker/verification/documents')
                .field('documentType', 'AADHAAR')
                .field('documentNumber', '222233334444')
                .attach('file', pngBuffer, 'charlie.png');
            const docId = uploadRes.body.document.id;

            // Bob attempts to delete
            const res = await bobAgent.delete(`/api/v1/worker/verification/documents/${docId}`);
            assert.equal(res.status, 403);
            assert.equal(res.body.errorCode, 'DOCUMENT_NOT_OWNED');
        });

        let drivingDocumentId;
        await test('first DRIVING_LICENSE upload creates version one', async () => {
            const res = await charlieAgent.post('/api/v1/worker/verification/documents')
                .set('Idempotency-Key', 'driving-create-1')
                .field('documentType', 'DRIVING_LICENSE').field('documentNumber', 'DL-123456')
                .attach('file', pngBuffer, 'license.png');
            assert.equal(res.status, 201);
            assert.equal(res.body.document.version, 1);
            drivingDocumentId = res.body.document.id;
        });

        await test('driving licence front and back file keys persist independently', async () => {
            const backUpload = await charlieAgent.post(`/api/v1/worker/verification/documents/${drivingDocumentId}/sides/back`)
                .attach('file', pngBuffer, 'licence-back.png');
            assert.equal(backUpload.status, 200);
            const profileRes = await charlieAgent.get('/api/v1/worker/verification');
            const saved = profileRes.body.data.uploadedDocuments.find(item => item.documentType === 'DRIVING_LICENSE');
            assert.equal(saved.frontFileName, 'license.png');
            assert.equal(saved.backFileName, 'licence-back.png');
            assert.equal(saved.hasFront, true);
            assert.equal(saved.hasBack, true);
        });

        await test('duplicate POST returns safe DOCUMENT_ALREADY_EXISTS response', async () => {
            const res = await charlieAgent.post('/api/v1/worker/verification/documents')
                .field('documentType', 'DRIVING_LICENSE').field('documentNumber', 'DL-654321')
                .attach('file', pngBuffer, 'license-new.png');
            assert.equal(res.status, 409);
            assert.equal(res.body.errorCode, 'DOCUMENT_ALREADY_EXISTS');
            assert.equal(res.body.allowedAction, 'REPLACE');
            assert.equal(res.body.frontFileId, undefined);
            assert.equal(res.body.documentNumberEncrypted, undefined);
        });

        await test('duplicate idempotency request returns original result', async () => {
            const res = await charlieAgent.post('/api/v1/worker/verification/documents')
                .set('Idempotency-Key', 'driving-create-1')
                .field('documentType', 'DRIVING_LICENSE').field('documentNumber', 'DL-123456')
                .attach('file', pngBuffer, 'license.png');
            assert.equal(res.status, 200);
            assert.equal(res.body.idempotent, true);
            assert.equal(res.body.document.id, drivingDocumentId);
        });

        await test('changed content with same idempotency key is rejected', async () => {
            const res = await charlieAgent.post('/api/v1/worker/verification/documents')
                .set('Idempotency-Key', 'driving-create-1')
                .field('documentType', 'DRIVING_LICENSE').field('documentNumber', 'DL-CHANGED')
                .attach('file', pngBuffer, 'license.png');
            assert.equal(res.status, 409);
            assert.equal(res.body.errorCode, 'IDEMPOTENCY_CONFLICT');
        });

        let replacementId;
        await test('PUT replacement preserves history and increments version', async () => {
            const res = await charlieAgent.put(`/api/v1/worker/verification/documents/${drivingDocumentId}`)
                .set('Idempotency-Key', 'driving-replace-1')
                .field('documentType', 'DRIVING_LICENSE').field('documentNumber', 'DL-654321')
                .attach('file', pngBuffer, 'replacement.png');
            assert.equal(res.status, 201);
            assert.equal(res.body.document.version, 2);
            replacementId = res.body.document.id;
            const oldDoc = await VerificationDocument.findById(drivingDocumentId);
            const replacement = await VerificationDocument.findById(replacementId);
            assert.equal(oldDoc.isCurrent, false);
            assert.equal(replacement.isCurrent, true);
            assert.equal(replacement.replacedDocumentId.toString(), drivingDocumentId);
            assert.equal(await VerificationDocument.countDocuments({ workerId: otherWorkerUser._id, documentType: 'DRIVING_LICENSE' }), 2);
            assert.equal(await VerificationDocument.countDocuments({ workerId: otherWorkerUser._id, documentType: 'DRIVING_LICENSE', isCurrent: true }), 1);
        });

        await test('current document DTO includes replacement and history count', async () => {
            const res = await charlieAgent.get('/api/v1/worker/verification');
            const doc = res.body.data.uploadedDocuments.find(item => item.documentType === 'DRIVING_LICENSE');
            assert.equal(doc.id, replacementId);
            assert.equal(doc.version, 2);
            assert.equal(doc.historicalVersionCount, 1);
        });

        await test('duplicate replacement idempotency request creates no version', async () => {
            const before = await VerificationDocument.countDocuments({ workerId: otherWorkerUser._id, documentType: 'DRIVING_LICENSE' });
            const res = await charlieAgent.put(`/api/v1/worker/verification/documents/${drivingDocumentId}`)
                .set('Idempotency-Key', 'driving-replace-1')
                .field('documentType', 'DRIVING_LICENSE').field('documentNumber', 'DL-654321')
                .attach('file', pngBuffer, 'replacement.png');
            assert.equal(res.status, 200);
            assert.equal(res.body.idempotent, true);
            assert.equal(await VerificationDocument.countDocuments({ workerId: otherWorkerUser._id, documentType: 'DRIVING_LICENSE' }), before);
        });

        await test('concurrent replacements leave exactly one current version', async () => {
            const makeReplacement = key => charlieAgent.put(`/api/v1/worker/verification/documents/${replacementId}`)
                .set('Idempotency-Key', key)
                .field('documentType', 'DRIVING_LICENSE').field('documentNumber', `DL-${key}`)
                .attach('file', pngBuffer, `${key}.png`);
            const results = await Promise.all([makeReplacement('concurrent-a'), makeReplacement('concurrent-b')]);
            assert.deepEqual(results.map(result => result.status).sort(), [201, 409]);
            assert.equal(await VerificationDocument.countDocuments({ workerId: otherWorkerUser._id, documentType: 'DRIVING_LICENSE', isCurrent: true }), 1);
            assert.ok(['CONCURRENT_REPLACEMENT', 'DOCUMENT_NOT_CURRENT'].includes(results.find(result => result.status === 409).body.errorCode));
        });

        await test('worker cannot replace another worker document', async () => {
            const res = await bobAgent.put(`/api/v1/worker/verification/documents/${replacementId}`)
                .field('documentType', 'DRIVING_LICENSE').field('documentNumber', 'DL-ATTACK')
                .attach('file', pngBuffer, 'attack.png');
            assert.equal(res.status, 403);
            assert.equal(res.body.errorCode, 'DOCUMENT_NOT_OWNED');
        });

        await test('customer cannot access replacement route', async () => {
            const res = await daveAgent.put(`/api/v1/worker/verification/documents/${replacementId}`)
                .field('documentType', 'DRIVING_LICENSE').field('documentNumber', 'DL-ATTACK')
                .attach('file', pngBuffer, 'attack.png');
            assert.equal(res.status, 403);
        });

        // Re-upload ADDRESS_PROOF to Bob to satisfy verification requirement
        await bobAgent.post('/api/v1/worker/verification/documents')
            .field('documentType', 'ADDRESS_PROOF')
            .field('documentNumber', 'ADD123456789')
            .attach('file', pdfBuffer, 'address.pdf');

        // Populate required profile fields
        await bobAgent.put('/api/v1/worker/verification/profile').send({
            fullName: 'Worker Bob Legal',
            dateOfBirth: '1990-01-01',
            phone: '9998881111',
            address: '123 Test Street',
            city: 'Bangalore',
            state: 'Karnataka',
            postalCode: '560001',
            profilePhotoId: 'https://images.unsplash.com/photo-1544025162-d76694265947'
        });

        await bobAgent.put('/api/v1/worker/verification/professional-details').send({
            primaryServiceCategoryId: cat._id,
            bio: 'Experienced electrician available for home service.',
            yearsOfExperience: 5,
            hourlyRate: 30000,
            dailyRate: 200000,
            serviceRadiusKm: 10
        });

        // 17. Submit verification snapshot succeeds
        let submissionId;
        await test('submit verification succeeds', async () => {
            const res = await bobAgent.post('/api/v1/worker/verification/submit').send({
                declarationAccepted: true,
                consentAccepted: true
            });
            assert.equal(res.status, 200);
            assert.equal(res.body.success, true);
            submissionId = res.body.data.submissionId;

            const refreshed = await bobAgent.get('/api/v1/worker/verification');
            assert.equal(refreshed.status, 200);
            const submittedAadhaar = refreshed.body.data.uploadedDocuments.find(item => item.documentType === 'AADHAAR');
            assert.equal(submittedAadhaar.frontFileName, 'aadhaar-front-replacement.png');
            assert.equal(submittedAadhaar.backFileName, 'aadhaar-back.png');
            assert.equal(submittedAadhaar.verificationStatus, 'PENDING_REVIEW');
            assert.equal(refreshed.body.data.profile.verificationStatus, 'PENDING_APPROVAL');
            const submission = await VerificationSubmission.findById(submissionId);
            assert.ok(submission.documentIds.some(id => id.toString() === aadhaarDocumentId));
        });

        await test('repeat KYC submission returns the existing submission without creating a duplicate', async () => {
            const before = await VerificationSubmission.countDocuments({ workerId: workerUser._id });
            const res = await bobAgent.post('/api/v1/worker/verification/submit').send({
                declarationAccepted: true,
                consentAccepted: true
            });
            assert.equal(res.status, 200);
            assert.equal(res.body.idempotent, true);
            assert.equal(res.body.data.submissionId, submissionId);
            assert.equal(await VerificationSubmission.countDocuments({ workerId: workerUser._id }), before);
        });

        // 18. Cannot edit documents while review is pending
        await test('upload new document fails when PENDING_APPROVAL', async () => {
            const res = await bobAgent.post('/api/v1/worker/verification/documents')
                .field('documentType', 'PAN')
                .field('documentNumber', 'ABCDE1234F')
                .attach('file', pngBuffer, 'pan.png');
            assert.equal(res.status, 400);
            assert.equal(res.body.errorCode, 'VERIFICATION_ALREADY_SUBMITTED');
        });

        // 19. Cannot delete document when PENDING_APPROVAL
        await test('delete document fails when PENDING_APPROVAL', async () => {
            const statusRes = await bobAgent.get('/api/v1/worker/verification');
            const doc = statusRes.body.data.uploadedDocuments.find(d => d.documentType === 'AADHAAR');

            const res = await bobAgent.delete(`/api/v1/worker/verification/documents/${doc.id}`);
            assert.equal(res.status, 400);
            assert.equal(res.body.errorCode, 'DOCUMENT_REVIEW_LOCKED');
        });

        // 20. Resubmit fails if current status is PENDING_APPROVAL
        await test('resubmit fails when verification status is PENDING_APPROVAL', async () => {
            const res = await bobAgent.post('/api/v1/worker/verification/resubmit').send({
                declarationAccepted: true,
                consentAccepted: true
            });
            assert.equal(res.status, 400);
            assert.equal(res.body.errorCode, 'VERIFICATION_CHANGES_NOT_ALLOWED');
        });

        // 21. Profile Photo Upload Succeeds
        await test('upload valid png profile photo succeeds', async () => {
            // Restore draft status for bob first to allow upload
            await WorkerProfile.updateOne({ userId: workerUser._id }, { verificationStatus: 'DRAFT' });

            const res = await bobAgent.post('/api/v1/worker/verification/profile-photo')
                .attach('file', pngBuffer, 'avatar.png');
            assert.equal(res.status, 200);
            assert.equal(res.body.success, true);
            assert.ok(res.body.photoUrl);
            assert.ok(res.body.photoUrl.startsWith('/api/v1/worker/verification/profile-photo/file/'));
        });

        await test('real JPEG profile photo persists to worker and user and remains retrievable', async () => {
            await WorkerProfile.updateOne({ userId: workerUser._id }, { verificationStatus: 'DRAFT' });
            const upload = await bobAgent.post('/api/v1/worker/verification/profile-photo')
                .attach('file', realJpegBuffer, 'worker-profile.jpg');
            assert.equal(upload.status, 200);

            const [savedProfile, savedUser] = await Promise.all([
                WorkerProfile.findOne({ userId: workerUser._id }),
                User.findById(workerUser._id)
            ]);
            assert.equal(savedProfile.profilePhotoId, upload.body.photoUrl);
            assert.equal(savedUser.profileImage, upload.body.photoUrl);

            const savedPhoto = await request(app).get(upload.body.photoUrl);
            assert.equal(savedPhoto.status, 200);
            assert.equal(savedPhoto.headers['content-type'], 'image/jpeg');
            assert.ok(Buffer.isBuffer(savedPhoto.body));
            assert.deepEqual(savedPhoto.body, realJpegBuffer);
        });

        // 22. Profile Photo Upload Fails on Invalid MIME type
        await test('upload invalid profile photo format (PDF) fails', async () => {
            const res = await bobAgent.post('/api/v1/worker/verification/profile-photo')
                .attach('file', pdfBuffer, 'avatar.pdf');
            assert.equal(res.status, 400);
            assert.equal(res.body.errorCode, 'INVALID_FILE_TYPE');
        });

        // 23. Served Profile Photo is reachable
        await test('serve profile photo file matches content type', async () => {
            const resPhoto = await bobAgent.post('/api/v1/worker/verification/profile-photo')
                .attach('file', pngBuffer, 'avatar.png');
            const fileUrl = resPhoto.body.photoUrl;
            
            const res = await request(app).get(fileUrl);
            assert.equal(res.status, 200);
            assert.equal(res.headers['content-type'], 'image/png');
        });

        // 24. Regression: select Front + Back -> upload Front -> Front UPLOADED -> Back enabled -> upload Back -> both persist
        await test('select Front + Back -> upload Front enables Back -> upload Back -> both sides persist after reload', async () => {
            const danaUser = await User.create({
                name: 'Worker Dana',
                email: 'dana@test.local',
                phone: '9998881119',
                passwordHash: await hashPassword('DanaPass123'),
                role: 'WORKER',
                status: 'ACTIVE'
            });
            await WorkerProfile.create({
                userId: danaUser._id,
                fullName: 'Worker Dana Legal',
                primaryServiceCategoryId: cat._id,
                verificationStatus: 'INCOMPLETE_PROFILE'
            });
            const danaAgent = request.agent(app);
            await danaAgent.post('/api/auth/login').send({ email: danaUser.email, password: 'DanaPass123' });

            const frontAsset = { uri: 'file:///front.png', name: 'aadhaar-front.png' };
            const backAsset = { uri: 'file:///back.png', name: 'aadhaar-back.png' };
            let selected = {
                'AADHAAR-front': frontAsset,
                'AADHAAR-back': backAsset,
            };
            let docs = [];

            const initialBackActions = getKycDocumentSideActions({
                side: 'back',
                selected: Boolean(selected['AADHAAR-back']),
                hasSide: false,
                hasDocument: false,
                hasFront: false,
                locked: false,
                sideBusy: false,
                uploading: false,
            });
            assert.equal(initialBackActions.uploadVisible, true);
            assert.equal(initialBackActions.uploadDisabled, true);

            const frontRes = await danaAgent.post('/api/v1/worker/verification/documents')
                .field('documentType', 'AADHAAR')
                .field('documentNumber', '444455556666')
                .attach('file', pngBuffer, 'aadhaar-front.png');
            assert.equal(frontRes.status, 201);
            assert.equal(frontRes.body.success, true);
            assert.equal(frontRes.body.document.hasFront, true);
            assert.equal(frontRes.body.document.hasBack, false);

            docs = mergeUploadedDocument(docs, frontRes.body.document);
            selected = clearUploadedSideSelection(selected, 'AADHAAR', 'front', frontAsset);
            assert.equal('AADHAAR-front' in selected, false);
            assert.equal(selected['AADHAAR-back'], backAsset);

            const savedAfterFront = docs.find(item => item.documentType === 'AADHAAR');
            assert.equal(savedAfterFront.hasFront, true);
            const backActionsAfterFront = getKycDocumentSideActions({
                side: 'back',
                selected: Boolean(selected['AADHAAR-back']),
                hasSide: Boolean(savedAfterFront.hasBack),
                hasDocument: Boolean(savedAfterFront.hasFront),
                hasFront: Boolean(savedAfterFront.hasFront),
                locked: false,
                sideBusy: false,
                uploading: false,
            });
            assert.equal(backActionsAfterFront.uploadVisible, true);
            assert.equal(backActionsAfterFront.uploadDisabled, false);

            const backRes = await danaAgent.post(`/api/v1/worker/verification/documents/${savedAfterFront.id}/sides/back`)
                .attach('file', pngBuffer, 'aadhaar-back.png');
            assert.equal(backRes.status, 200);
            assert.equal(backRes.body.success, true);
            assert.equal(backRes.body.document.hasFront, true);
            assert.equal(backRes.body.document.hasBack, true);

            docs = mergeUploadedDocument(docs, backRes.body.document);
            selected = clearUploadedSideSelection(selected, 'AADHAAR', 'back', backAsset);
            assert.equal('AADHAAR-back' in selected, false);

            const reloadRes = await danaAgent.get('/api/v1/worker/verification');
            assert.equal(reloadRes.status, 200);
            const persisted = reloadRes.body.data.uploadedDocuments.find(item => item.documentType === 'AADHAAR');
            assert.ok(persisted);
            assert.equal(persisted.hasFront, true);
            assert.equal(persisted.hasBack, true);
            assert.equal(persisted.frontFileName, 'aadhaar-front.png');
            assert.equal(persisted.backFileName, 'aadhaar-back.png');
        });

        // 25. Regression: strict calendar dates, issue <= expiry, optional expiry, and per-document isolation
        await test('date validation rejects invalid calendar dates and issue > expiry without blocking unrelated docs', async () => {
            assert.equal(isValidCalendarDate('2030-08-46'), false);
            assert.equal(isValidCalendarDate('2026-02-30'), false);
            assert.equal(isValidCalendarDate('2026-02-29'), false);
            assert.equal(isValidCalendarDate('2024-02-29'), true);
            assert.equal(isValidCalendarDate('2000-09-09'), true);

            const invalidCal = validateKycDocumentDates({
                documentType: 'POLICE_VERIFICATION',
                issueDate: '2030-08-46',
                expiryDate: '2000-09-09',
                requireIssueDateOnMissing: true,
            });
            assert.equal(invalidCal.valid, false);
            assert.ok(invalidCal.issueDateError);

            const issueAfterExpiry = validateKycDocumentDates({
                documentType: 'POLICE_VERIFICATION',
                issueDate: '2026-06-01',
                expiryDate: '2026-01-01',
                requireIssueDateOnMissing: true,
            });
            assert.equal(issueAfterExpiry.valid, false);
            assert.ok(issueAfterExpiry.expiryDateError);

            const validOptionalExpiry = validateKycDocumentDates({
                documentType: 'POLICE_VERIFICATION',
                issueDate: '2026-01-15',
                expiryDate: '',
                requireIssueDateOnMissing: true,
            });
            assert.equal(validOptionalExpiry.valid, true);

            const aadhaarWhilePoliceInvalid = validateKycDocumentDates({
                documentType: 'AADHAAR',
                issueDate: '',
                expiryDate: '',
                requireIssueDateOnMissing: true,
            });
            assert.equal(aadhaarWhilePoliceInvalid.valid, true);

            const badBackendDay = await bobAgent.post('/api/v1/worker/verification/documents')
                .field('documentType', 'POLICE_VERIFICATION')
                .field('documentNumber', 'PV-BAD-46')
                .field('issueDate', '2030-08-46')
                .attach('file', pngBuffer, 'pv-bad.png');
            assert.equal(badBackendDay.status, 400);
            assert.equal(badBackendDay.body.errorCode, 'DOCUMENT_DATE_INVALID');

            const badBackendOrder = await bobAgent.post('/api/v1/worker/verification/documents')
                .field('documentType', 'POLICE_VERIFICATION')
                .field('documentNumber', 'PV-ORDER-1')
                .field('issueDate', '2026-06-01')
                .field('expiryDate', '2026-01-01')
                .attach('file', pngBuffer, 'pv-order.png');
            assert.equal(badBackendOrder.status, 400);
            assert.equal(badBackendOrder.body.errorCode, 'DOCUMENT_DATE_INVALID');
        });

        await test('replacing sides and PATCH metadata preserves ownership, file sides, and verification state', async () => {
            const existingProfile = await bobAgent.get('/api/v1/worker/verification');
            let pvDoc = existingProfile.body.data.uploadedDocuments.find(item => item.documentType === 'POLICE_VERIFICATION');
            if (!pvDoc) {
                const pvUpload = await bobAgent.post('/api/v1/worker/verification/documents')
                    .field('documentType', 'POLICE_VERIFICATION')
                    .field('documentNumber', 'PV-SIDE-2026')
                    .field('issueDate', '2026-01-10')
                    .field('expiryDate', '2027-01-10')
                    .attach('file', pngBuffer, 'pv-front-v1.png');
                assert.equal(pvUpload.status, 201);
                pvDoc = pvUpload.body.document;
            }
            const pvId = pvDoc.id;

            const patchInitDates = await bobAgent.patch(`/api/v1/worker/verification/documents/${pvId}`)
                .send({ issueDate: '2026-01-10', expiryDate: '2027-01-10' });
            assert.equal(patchInitDates.status, 200);
            assert.equal(patchInitDates.body.success, true);

            const frontReplace = await bobAgent.post(`/api/v1/worker/verification/documents/${pvId}/sides/front`)
                .attach('file', pngBuffer, 'pv-front-v2.png');
            assert.equal(frontReplace.status, 200);
            assert.equal(frontReplace.body.success, true);

            const backReplace = await bobAgent.post(`/api/v1/worker/verification/documents/${pvId}/sides/back`)
                .attach('file', pngBuffer, 'pv-back-v2.png');
            assert.equal(backReplace.status, 200);
            assert.equal(backReplace.body.success, true);

            const afterSides = await bobAgent.get('/api/v1/worker/verification');
            const pvSavedAfterSides = afterSides.body.data.uploadedDocuments.find(item => item.id === pvId);
            assert.equal(pvSavedAfterSides.frontFileName, 'pv-front-v2.png');
            assert.equal(pvSavedAfterSides.backFileName, 'pv-back-v2.png');
            assert.equal(pvSavedAfterSides.documentNumberLast4, pvDoc.documentNumberLast4);
            assert.equal(String(pvSavedAfterSides.issueDate).slice(0, 10), '2026-01-10');
            assert.equal(String(pvSavedAfterSides.expiryDate).slice(0, 10), '2027-01-10');
            const statusBeforeMetadataPatch = pvSavedAfterSides.verificationStatus;

            const patchDates = await bobAgent.patch(`/api/v1/worker/verification/documents/${pvId}`)
                .send({ issueDate: '2026-02-15', expiryDate: '2027-02-15' });
            assert.equal(patchDates.status, 200);
            assert.equal(patchDates.body.success, true);

            const patchReference = await bobAgent.patch(`/api/v1/worker/verification/documents/${pvId}`)
                .send({ documentNumber: 'PV-REF-UPDATED' });
            assert.equal(patchReference.status, 200);
            assert.equal(patchReference.body.document.documentNumberLast4, 'ATED');
            const encryptedReference = await VerificationDocument.findById(pvId).select('+documentNumberEncrypted');
            assert.notEqual(encryptedReference.documentNumberEncrypted, 'PV-REF-UPDATED');

            const afterPatch = await bobAgent.get('/api/v1/worker/verification');
            const pvSavedAfterPatch = afterPatch.body.data.uploadedDocuments.find(item => item.id === pvId);
            assert.equal(pvSavedAfterPatch.frontFileName, 'pv-front-v2.png');
            assert.equal(pvSavedAfterPatch.backFileName, 'pv-back-v2.png');
            assert.equal(String(pvSavedAfterPatch.issueDate).slice(0, 10), '2026-02-15');
            assert.equal(String(pvSavedAfterPatch.expiryDate).slice(0, 10), '2027-02-15');
            assert.equal(pvSavedAfterPatch.documentNumberLast4, 'ATED');
            assert.equal(pvSavedAfterPatch.verificationStatus, statusBeforeMetadataPatch);

            const invalidDate = await bobAgent.patch(`/api/v1/worker/verification/documents/${pvId}`)
                .send({ expiryDate: '2027-02-30' });
            assert.equal(invalidDate.status, 400);
            assert.equal(invalidDate.body.errorCode, 'DOCUMENT_DATE_INVALID');

            const invalidReference = await bobAgent.patch(`/api/v1/worker/verification/documents/${pvId}`)
                .send({ documentNumber: '' });
            assert.equal(invalidReference.status, 400);
            assert.equal(invalidReference.body.errorCode, 'DOCUMENT_NUMBER_INVALID');

            const unsupportedField = await bobAgent.patch(`/api/v1/worker/verification/documents/${pvId}`)
                .send({ verificationStatus: 'APPROVED' });
            assert.equal(unsupportedField.status, 400);
            assert.equal(unsupportedField.body.errorCode, 'DOCUMENT_METADATA_FIELD_INVALID');

            const missingDocument = await bobAgent.patch(`/api/v1/worker/verification/documents/${new mongoose.Types.ObjectId()}`)
                .send({ expiryDate: '2027-03-15' });
            assert.equal(missingDocument.status, 404);
            assert.equal(missingDocument.body.errorCode, 'DOCUMENT_NOT_FOUND');

            const foreignDocument = await charlieAgent.patch(`/api/v1/worker/verification/documents/${pvId}`)
                .send({ documentNumber: 'PV-REF-FOREIGN' });
            assert.equal(foreignDocument.status, 404);
            const afterForeignPatch = await bobAgent.get('/api/v1/worker/verification');
            const pvAfterForeignPatch = afterForeignPatch.body.data.uploadedDocuments.find(item => item.id === pvId);
            assert.equal(pvAfterForeignPatch.documentNumberLast4, 'ATED');
            assert.equal(pvAfterForeignPatch.frontFileName, 'pv-front-v2.png');
            assert.equal(pvAfterForeignPatch.backFileName, 'pv-back-v2.png');
        });

        await test('expiry days calculation avoids timezone off-by-one and treats future dates as valid', async () => {
            const ref = new Date(2026, 11, 8, 23, 30, 0); // 2026-12-08 late local evening
            assert.equal(getKycExpiryDaysRemaining('2026-12-08T00:00:00.000Z', ref), 0);
            assert.equal(getKycExpiryDaysRemaining('2027-08-09', ref), 244);
            assert.ok(getKycExpiryDaysRemaining('2000-09-09', ref) < 0);
        });

        console.log(`WORKER_DOCUMENTS_TESTS_EXECUTED=${passed + failed} PASSED=${passed} FAILED=${failed}`);
        if (failed > 0) {
            throw new Error('Worker document integration tests failed:\n' + failures.join('\n'));
        }
    } finally {
        await stopTestEnvironment();
    }
}

main().catch(error => {
    console.error(error);
    process.exitCode = 1;
});
