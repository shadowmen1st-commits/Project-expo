process.env.NODE_ENV = 'test';
import assert from 'node:assert/strict';
import request from 'supertest';
import { startReplicaSetTestEnvironment, stopTestEnvironment, createTestApp } from './helpers/testEnvironment.js';
import { createCustomer, createAdmin, authHeaderFor } from './helpers/testFixtures.js';

let passed = 0;
let failed = 0;
const failures = [];

async function test(name, fn) {
    try {
        await fn();
        passed++;
        console.log(`PASS ${name}`);
    } catch (e) {
        failed++;
        failures.push(`${name}: ${e.message}`);
        console.error(`FAIL ${name}: ${e.message}`);
    }
}

async function main() {
    await startReplicaSetTestEnvironment();
    const app = await createTestApp();

    try {
        const admin = await createAdmin();
        const customer = await createCustomer();

        // 1. Business registration with part-time worker details
        const bizPayload = {
            companyName: 'Sunrise Brew Cafe',
            email: `cafe_${Date.now()}@test.com`,
            phone: '+919811112233',
            address: '14 Market Lane',
            city: 'New Delhi',
            state: 'Delhi',
            pincode: '110001',
            businessType: 'Cafe',
            description: 'Morning coffee & snacks cafe',
            workDescription: 'Helper / Cleaning / Kitchen Assistance',
            previousWorkExperience: '4 years in cafe and hospitality service',
            previousWorkplaces: ['Cafe', 'Restaurant'],
            serviceArea: 'Central Delhi',
            logo: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
            preferredWorkerGender: 'ANY',
            workTiming: '5:00 AM to 10:00 AM',
            employmentType: 'PART_TIME',
            availableDays: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'],
            expectedPayment: '₹350/day',
            authorizedPersonName: 'Ramesh Sharma',
            authorizedPersonPhone: '+919811112233',
            password: 'Password123',
            confirmPassword: 'Password123',
        };

        const regRes = await request(app).post('/api/v1/company/register').send(bizPayload);
        await test('business owner registers Cafe with work details', () => {
            assert.equal(regRes.status, 201);
            assert.equal(regRes.body.user?.role, 'COMPANY');
        });

        let companyToken = regRes.body.accessToken || regRes.body.token;
        if (!companyToken) {
            const loginRes = await request(app)
                .post('/api/v1/company/login')
                .send({ email: bizPayload.email, password: bizPayload.password });
            companyToken = loginRes.body.accessToken || loginRes.body.token;
        }
        const companyUserId = regRes.body.user?.id || regRes.body.user?._id;

        // 2. Unapproved business is NOT in public approved list
        const approvedBefore = await request(app).get('/api/v1/company/approved');
        await test('unapproved business is hidden from public approved list', () => {
            assert.equal(approvedBefore.status, 200);
            const found = (approvedBefore.body.businesses || []).some(
                (b) => b.companyName === 'Sunrise Brew Cafe'
            );
            assert.equal(found, false);
        });

        // 3. Business owner can view and update their registration
        const profileRes = await request(app)
            .get('/api/v1/company/profile')
            .set({ Authorization: `Bearer ${companyToken}` });
        await test('business owner can view submitted registration', () => {
            assert.equal(profileRes.status, 200);
            const prof = profileRes.body.profile || profileRes.body.company || profileRes.body;
            assert.equal(prof.businessType, 'Cafe');
            assert.equal(prof.workTiming, '5:00 AM to 10:00 AM');
            assert.equal(prof.employmentType, 'PART_TIME');
        });

        const updateProfRes = await request(app)
            .put('/api/v1/company/profile')
            .set({ Authorization: `Bearer ${companyToken}` })
            .send({ workTiming: '5:30 AM to 10:30 AM', expectedPayment: '₹400/day' });
        await test('business owner can update work timing and pay', () => {
            assert.equal(updateProfRes.status, 200);
            assert.equal(updateProfRes.body.profile.workTiming, '5:30 AM to 10:30 AM');
        });

        // 4. Admin approves business -> appears in approved list without private contact details
        const approveRes = await request(app)
            .post(`/api/v1/admin/company-verifications/${companyUserId}/approve`)
            .set(authHeaderFor(admin));
        await test('admin can approve business registration', () => {
            assert.equal(approveRes.status, 200);
        });

        const approvedAfter = await request(app).get('/api/v1/company/approved');
        await test('approved business appears publicly without exposing private email/phone', () => {
            assert.equal(approvedAfter.status, 200);
            const found = (approvedAfter.body.businesses || []).find(
                (b) => b.companyName === 'Sunrise Brew Cafe'
            );
            assert.ok(found);
            assert.ok(found.logo && found.logo.startsWith('data:image/png;base64,'));
            assert.equal(found.previousWorkExperience, '4 years in cafe and hospitality service');
            assert.deepEqual(found.previousWorkplaces, ['Cafe', 'Restaurant']);
            assert.equal(found.serviceArea, 'Central Delhi');
            assert.equal(found.email, undefined);
            assert.equal(found.phone, undefined);
            assert.equal(found.authorizedPersonPhone, undefined);
        });

        // 5. Unauthorized customer cannot manage emergency contacts
        const unauthRes = await request(app)
            .post('/api/v1/admin/emergency-contacts')
            .set(authHeaderFor(customer))
            .send({ category: 'AMBULANCE', displayName: 'Ambulance', contactNumber: '102' });
        await test('customer cannot create emergency contacts (403)', () => {
            assert.equal(unauthRes.status, 403);
        });

        // 6. Admin validation rejects invalid phone number
        const badPhoneRes = await request(app)
            .post('/api/v1/admin/emergency-contacts')
            .set(authHeaderFor(admin))
            .send({ category: 'AMBULANCE', displayName: 'Ambulance', contactNumber: 'ab' });
        await test('invalid emergency phone number rejected (400)', () => {
            assert.equal(badPhoneRes.status, 400);
        });

        // 7. Admin creates active and inactive emergency contacts
        const ambRes = await request(app)
            .post('/api/v1/admin/emergency-contacts')
            .set(authHeaderFor(admin))
            .send({
                category: 'AMBULANCE',
                displayName: 'Ambulance',
                contactNumber: '102',
                description: 'Medical emergency',
                isActive: true,
            });
        await test('admin can create emergency contact', () => {
            assert.equal(ambRes.status, 201);
            assert.equal(ambRes.body.contact.contactNumber, '102');
        });

        const ambId = ambRes.body.contact._id;
        const legacyPublicRes = await request(app).get('/api/emergency-contacts');
        await test('legacy public emergency route alias returns active admin contacts', () => {
            assert.equal(legacyPublicRes.status, 200);
            assert.equal(legacyPublicRes.body.contacts[0].contactNumber, '102');
        });

        const polRes = await request(app)
            .post('/api/v1/admin/emergency-contacts')
            .set(authHeaderFor(admin))
            .send({
                category: 'POLICE',
                displayName: 'Police',
                contactNumber: '112',
                isActive: false,
            });
        await test('admin can create inactive emergency contact', () => {
            assert.equal(polRes.status, 201);
            assert.equal(polRes.body.contact.isActive, false);
        });

        const otherRes = await request(app)
            .post('/api/v1/admin/emergency-contacts')
            .set(authHeaderFor(admin))
            .send({
                category: 'OTHER',
                displayName: 'Test Other Emergency Service',
                contactNumber: '12345',
                isActive: false,
            });
        await test('admin can save a contact in the Other category', () => {
            assert.equal(otherRes.status, 201);
            assert.equal(otherRes.body.contact.category, 'OTHER');
        });

        for (const category of [
            'NATIONAL_EMERGENCY',
            'FIRE_RESCUE',
            'CHILD_HELPLINE',
            'DISASTER_MANAGEMENT',
            'RAILWAY',
            'CYBER_CRIME',
        ]) {
            const categoryRes = await request(app)
                .post('/api/v1/admin/emergency-contacts')
                .set(authHeaderFor(admin))
                .send({
                    category,
                    displayName: `${category} test contact`,
                    contactNumber: '12345',
                    isActive: false,
                });
            await test(`admin can save ${category} contacts`, () => {
                assert.equal(categoryRes.status, 201);
                assert.equal(categoryRes.body.contact.category, category);
            });
        }

        // 8. Public endpoint returns ONLY active contacts
        const pubRes = await request(app).get('/api/v1/emergency-contacts');
        await test('public emergency endpoint hides inactive contacts', () => {
            assert.equal(pubRes.status, 200);
            const list = pubRes.body.contacts || [];
            assert.equal(list.length, 1);
            assert.equal(list[0].contactNumber, '102');
        });

        // 9. Admin can update emergency contact number & toggle status
        const editRes = await request(app)
            .put(`/api/v1/admin/emergency-contacts/${ambId}`)
            .set(authHeaderFor(admin))
            .send({ displayName: 'Emergency Ambulance', contactNumber: '108' });
        await test('admin can edit emergency contact name and number', () => {
            assert.equal(editRes.status, 200);
            assert.equal(editRes.body.contact.contactNumber, '108');
        });

        const pubAfterEdit = await request(app).get('/api/v1/emergency-contacts');
        await test('customer emergency list reflects admin contact edits', () => {
            assert.equal(pubAfterEdit.status, 200);
            assert.equal(pubAfterEdit.body.contacts[0].contactNumber, '108');
            assert.equal(pubAfterEdit.body.contacts[0].displayName, 'Emergency Ambulance');
        });

        const toggleRes = await request(app)
            .patch(`/api/v1/admin/emergency-contacts/${ambId}/status`)
            .set(authHeaderFor(admin))
            .send({ isActive: false });
        await test('admin can deactivate emergency contact', () => {
            assert.equal(toggleRes.status, 200);
            assert.equal(toggleRes.body.contact.isActive, false);
        });

        const pubAfterDeactivate = await request(app).get('/api/v1/emergency-contacts');
        await test('deactivated contact no longer returned to customers', () => {
            assert.equal(pubAfterDeactivate.status, 200);
            assert.equal(pubAfterDeactivate.body.contacts.length, 0);
            assert.equal(pubAfterDeactivate.body.configured, false);
        });

        console.log(`BUSINESS_EMERGENCY_TESTS_EXECUTED=${passed + failed} PASSED=${passed} FAILED=${failed}`);
        if (failed > 0) {
            console.error(failures.join('\n'));
            process.exitCode = 1;
        }
    } finally {
        await stopTestEnvironment();
    }
}

main();
