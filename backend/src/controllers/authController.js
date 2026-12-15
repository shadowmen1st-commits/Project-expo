import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import User from '../models/User.js';
import RefreshToken from '../models/RefreshToken.js';
import WorkerProfile from '../models/WorkerProfile.js';
import AuditLog from '../models/AuditLog.js';
import CompanyProfile from '../models/CompanyProfile.js';
import CompanyWallet from '../models/CompanyWallet.js';
import { registerSchema, loginSchema } from '../utils/validation.js';
import { hashPassword, comparePassword, signAccessToken, signRefreshToken, verifyRefreshToken } from '../utils/authUtils.js';
import { validateFileBuffer } from '../utils/fileValidator.js';
import mongoose from 'mongoose';
import { getWorkerVerificationStages } from '../utils/workerVerificationStages.js';

const ACCESS_COOKIE='access_token', REFRESH_COOKIE='refreshToken';
const hashToken = token => crypto.createHash('sha256').update(token).digest('hex');
const cookies = req => Object.fromEntries(String(req.headers.cookie||'').split(';').map(v=>v.trim().split('=').map(decodeURIComponent)).filter(v=>v.length===2));
const cookieOptions = (maxAge,path='/') => ({httpOnly:true,secure:process.env.NODE_ENV==='production',sameSite:process.env.NODE_ENV==='production'?'none':'lax',path,maxAge});
export const safeUser = (user, profile = null) => {
    const vStatus = profile?.verificationStatus || user.verificationStatus || (user.role === 'WORKER' ? 'NOT_SUBMITTED' : undefined);
    return {
        id: user._id,
        _id: user._id,
        name: user.name,
        email: user.email,
        phone: user.phone,
        role: user.role,
        status: user.status,
        emailVerified: !!user.emailVerified,
        phoneVerified: !!user.phoneVerified,
        profileImage: user.profileImage,
        preferredLanguage: user.preferredLanguage || 'en',
        verificationStatus: vStatus,
        kycStatus: vStatus,
        isKycVerified: vStatus === 'APPROVED',
        ...(user.role === 'WORKER' && profile ? {
            driverType: profile.driverType || 'SOLO',
            ...getWorkerVerificationStages(profile),
        } : {}),
    };
};
export const setSessionCookies = (res,accessToken,refreshToken) => {res.cookie(ACCESS_COOKIE,accessToken,cookieOptions(15*60*1000));res.cookie(REFRESH_COOKIE,refreshToken,cookieOptions(7*24*60*60*1000, '/'));};
export const clearSessionCookies = res => {res.clearCookie(ACCESS_COOKIE,cookieOptions(0));res.clearCookie(REFRESH_COOKIE,cookieOptions(0, '/'));};
export async function issueSession(user){const base={userId:user._id.toString(),role:user.role,email:user.email};const accessToken=signAccessToken({...base,tokenId:crypto.randomUUID()});const refreshToken=signRefreshToken({...base,tokenId:crypto.randomUUID()});await RefreshToken.create({userId:user._id,tokenHash:hashToken(refreshToken),expiresAt:new Date(Date.now()+7*24*60*60*1000)});return{accessToken,refreshToken};}
async function audit(user,action,req,after={}){await AuditLog.create({actor:user._id,action,resourceType:'User',resourceId:user._id.toString(),beforeSnapshot:{},afterSnapshot:after,ipAddress:req.ip,userAgent:req.get?.('user-agent'),requestId:req.requestId});}

export const register=async(req,res,next)=>{try{const data=registerSchema.parse(req.body);const driverType=data.driverType||'SOLO';let validatedCompanyId=null;if(data.role==='WORKER'){if(driverType==='AGENCY'){if(!data.companyId||!mongoose.Types.ObjectId.isValid(data.companyId)){return res.status(400).json({statusCode:400,errorCode:'COMPANY_ID_REQUIRED',field:'companyId',message:'Please select a valid verified agency.'});}const [companyUser,companyProfile]=await Promise.all([User.exists({_id:data.companyId,role:'COMPANY',status:'ACTIVE'}),CompanyProfile.exists({userId:data.companyId,verificationStatus:{$in:['APPROVED','VERIFIED']}})]);if(!companyUser||!companyProfile){return res.status(400).json({statusCode:400,errorCode:'INVALID_OR_UNVERIFIED_AGENCY',field:'companyId',message:'Selected agency is not verified or active.'});}validatedCompanyId=data.companyId;}else if(data.companyId){return res.status(400).json({statusCode:400,errorCode:'SOLO_CANNOT_HAVE_COMPANY',field:'companyId',message:'Solo drivers cannot be associated with an agency.'});}}const [emailExists,phoneExists]=await Promise.all([User.exists({email:data.email}),User.exists({phone:data.phone})]);if(emailExists)return res.status(409).json({statusCode:409,errorCode:'EMAIL_EXISTS',field:'email',message:'This email address is already registered. Please sign in instead.'});if(phoneExists)return res.status(409).json({statusCode:409,errorCode:'PHONE_EXISTS',field:'phone',message:'This mobile number is already registered. Use another number or sign in.'});const user=await User.create({name:data.name,email:data.email,phone:data.phone,passwordHash:await hashPassword(data.password),role:data.role,status:'ACTIVE'});let workerProfile = null;try{if(data.role==='WORKER'){workerProfile = await WorkerProfile.create({userId:user._id,driverType,companyId:validatedCompanyId,agencyVerificationStatus:driverType==='AGENCY'?'PENDING':undefined,superAdminVerificationStatus:'PENDING',verificationStatus:'NOT_SUBMITTED',isPubliclyVisible:false,isOnline:false,verificationBadge:false});}else if(data.role==='COMPANY'){await CompanyProfile.create({userId:user._id,companyName:data.name,email:data.email,phone:data.phone,address:'TBD',city:'TBD',state:'TBD',pincode:'000000',businessType:'Other',description:'Member of HyperLocal Platform',authorizedPersonName:data.name,authorizedPersonPhone:data.phone,verificationStatus:'PENDING'});await CompanyWallet.create({companyId:user._id,availableBalancePaise:0,pendingAmountPaise:0,escrowAmountPaise:0,totalSpentPaise:0});}await audit(user,'AUTH_REGISTERED',req,{role:user.role});}catch(error){await User.deleteOne({_id:user._id});throw error;}return res.status(201).json({success:true,message:'Registration successful.',user:safeUser(user, workerProfile)});}catch(error){console.error("REGISTER ERROR:", error.message);if(error?.code===11000){const field=error.keyPattern?.email?'email':'phone';return res.status(409).json({statusCode:409,errorCode:field==='email'?'EMAIL_EXISTS':'PHONE_EXISTS',field,message:field==='email'?'This email address is already registered. Please sign in instead.':'This mobile number is already registered. Use another number or sign in.'});}next(error);}};

export const login=async(req,res,next)=>{try{const {email,phone,password,requiredRole}=loginSchema.parse(req.body);const user=await User.findOne(email?{email}:{phone}).select('+passwordHash');const valid=user&&await comparePassword(password,user.passwordHash);if(!valid){if(user){user.failedLoginAttempts+=1;if(user.failedLoginAttempts>=5){user.lockedUntil=new Date(Date.now()+60*60*1000);user.failedLoginAttempts=0;}await user.save();}return res.status(401).json({statusCode:401,errorCode:'INVALID_CREDENTIALS',message:'Invalid email or password.'});}if(user.lockedUntil&&user.lockedUntil>new Date())return res.status(423).json({statusCode:423,errorCode:'ACCOUNT_LOCKED',message:'Account is temporarily locked.'});if(user.status!=='ACTIVE')return res.status(403).json({statusCode:403,errorCode:'ACCOUNT_DISABLED',message:'This account is unavailable. Please contact support.'});const allowedRoles=requiredRole==='STAFF'?['ADMIN','SUPER_ADMIN','COMPANY']:requiredRole?[requiredRole]:null;if(allowedRoles&&!allowedRoles.includes(user.role)){const message=requiredRole==='WORKER'?'This sign-in page is only for worker accounts.':requiredRole==='CUSTOMER'?'This sign-in page is only for customer accounts.':'This sign-in page is for admin and company accounts.';return res.status(403).json({statusCode:403,errorCode:'ROLE_MISMATCH',message});}user.failedLoginAttempts=0;user.lockedUntil=undefined;user.lastLoginAt=new Date();await user.save();const session=await issueSession(user);setSessionCookies(res,session.accessToken,session.refreshToken);let workerProfile = null;if(user.role==='WORKER'){workerProfile = await WorkerProfile.findOne({userId:user._id});}else if(user.role==='COMPANY'){workerProfile = await CompanyProfile.findOne({userId:user._id});}await audit(user,'AUTH_LOGIN_SUCCEEDED',req,{role:user.role});return res.status(200).json({success:true,accessToken:session.accessToken,refreshToken:session.refreshToken,user:safeUser(user, workerProfile)});}catch(error){next(error);}};

export const refresh=async(req,res,next)=>{const token=cookies(req)[REFRESH_COOKIE]||req.body?.refreshToken;if(!token)return res.status(401).json({statusCode:401,errorCode:'REFRESH_TOKEN_REQUIRED',message:'Session token is required.'});try{verifyRefreshToken(token);const record=await RefreshToken.findOne({tokenHash:hashToken(token)});if(!record)return res.status(401).json({statusCode:401,errorCode:'INVALID_TOKEN',message:'Invalid session token.'});const user=await User.findById(record.userId);if(!user||user.status!=='ACTIVE')return res.status(403).json({statusCode:403,errorCode:'SESSION_REVOKED',message:'Session is unavailable.'});if(record.isUsed||record.isRevoked||record.expiresAt<new Date()){await RefreshToken.updateMany({userId:user._id},{isRevoked:true});clearSessionCookies(res);return res.status(403).json({statusCode:403,errorCode:'REUSE_ATTACK_DETECTED',message:'Session reuse detected. Please sign in again.'});}record.isUsed=true;const session=await issueSession(user);record.replacedByTokenHash=hashToken(session.refreshToken);await record.save();setSessionCookies(res,session.accessToken,session.refreshToken);let workerProfile = null;if(user.role==='WORKER'){workerProfile = await WorkerProfile.findOne({userId:user._id});}else if(user.role==='COMPANY'){workerProfile = await CompanyProfile.findOne({userId:user._id});}return res.status(200).json({success:true,accessToken:session.accessToken,refreshToken:session.refreshToken,user:safeUser(user, workerProfile)});}catch(error){if(['JsonWebTokenError','TokenExpiredError'].includes(error.name))return res.status(401).json({statusCode:401,errorCode:'INVALID_TOKEN',message:'Invalid session token.'});next(error);}};

export const logout=async(req,res,next)=>{try{const token=cookies(req)[REFRESH_COOKIE]||req.body?.refreshToken;if(token)await RefreshToken.updateOne({tokenHash:hashToken(token)},{isRevoked:true});clearSessionCookies(res);return res.status(200).json({success:true,message:'Logout successful.'});}catch(error){next(error);}};

export const me=async(req,res,next)=>{try{const user=await User.findById(req.user.userId);if(!user)return res.status(401).json({statusCode:401,errorCode:'UNAUTHENTICATED',message:'Authentication required.'});let profile = null;if(user.role==='COMPANY'){profile=await CompanyProfile.findOne({userId:user._id});}else if(user.role==='WORKER'){profile=await WorkerProfile.findOne({userId:user._id});}return res.status(200).json({success:true,user:safeUser(user, profile)});}catch(error){next(error);}};

export const updateProfile=async(req,res,next)=>{try{const userId=req.user.userId;const {name,phone,profileImage,preferredLanguage}=req.body;const user=await User.findById(userId);if(!user)return res.status(404).json({success:false,message:'User not found.'});if(name!==undefined&&name.trim())user.name=name.trim();if(phone!==undefined)user.phone=phone.trim()||undefined;if(profileImage!==undefined)user.profileImage=profileImage;if(preferredLanguage!==undefined)user.preferredLanguage=preferredLanguage;await user.save();await audit(user,'AUTH_PROFILE_UPDATED',req,{name:user.name,phone:user.phone});const profile=user.role==='WORKER'?await WorkerProfile.findOne({userId}):null;return res.status(200).json({success:true,message:'Profile updated successfully.',user:safeUser(user,profile)});}catch(error){if(error?.code===11000){return res.status(409).json({success:false,errorCode:'PHONE_EXISTS',message:'This phone number is already in use by another account.'});}next(error);}};

export const changePassword=async(req,res,next)=>{try{const userId=req.user.userId;const {currentPassword,newPassword}=req.body;if(!currentPassword||!newPassword){return res.status(400).json({success:false,message:'Both current password and new password are required.'});}if(newPassword.length<6){return res.status(400).json({success:false,message:'New password must be at least 6 characters.'});}const user=await User.findById(userId).select('+passwordHash');if(!user)return res.status(404).json({success:false,message:'User not found.'});if(user.passwordHash){const isMatch=await comparePassword(currentPassword,user.passwordHash);if(!isMatch){return res.status(400).json({success:false,errorCode:'INVALID_CURRENT_PASSWORD',message:'Current password is incorrect.'});}}user.passwordHash=await hashPassword(newPassword);await user.save();await audit(user,'AUTH_PASSWORD_CHANGED',req);return res.status(200).json({success:true,message:'Password changed successfully.'});}catch(error){next(error);}};

export const uploadProfileImage=async(req,res,next)=>{
    try {
        const userId = req.user.userId;

        if (!req.file) {
            return res.status(400).json({
                statusCode: 400,
                errorCode: 'FILE_REQUIRED',
                message: 'No profile photo file uploaded.'
            });
        }

        try {
            validateFileBuffer(req.file.buffer, req.file.originalname, req.file.mimetype, 5 * 1024 * 1024);
        } catch (fErr) {
            let msg = 'File security or type check failed.';
            if (fErr.message === 'FILE_TOO_LARGE') msg = 'Image must be smaller than 5 MB.';
            else if (['FILE_EXTENSION_NOT_ALLOWED', 'FILE_MIME_NOT_ALLOWED', 'FILE_SIGNATURE_MISMATCH'].includes(fErr.message)) {
                msg = 'Please upload a JPG, PNG, or WEBP image.';
            }
            return res.status(400).json({
                statusCode: 400,
                errorCode: fErr.message,
                message: msg
            });
        }

        const allowedMimes = ['image/jpeg', 'image/jpg', 'image/png', 'image/webp'];
        if (!allowedMimes.includes(req.file.mimetype.toLowerCase())) {
            return res.status(400).json({
                statusCode: 400,
                errorCode: 'INVALID_FILE_TYPE',
                message: 'Please upload a JPG, PNG, or WEBP image.'
            });
        }

        const ext = path.extname(req.file.originalname).toLowerCase() || '.jpg';
        const randomName = `${crypto.randomUUID()}${ext}`;

        // Upload to GridFS
        const bucket = new mongoose.mongo.GridFSBucket(mongoose.connection.db, {
            bucketName: 'profilePhotos'
        });
        const uploadStream = bucket.openUploadStream(randomName, {
            contentType: req.file.mimetype
        });
        
        await new Promise((resolve, reject) => {
            uploadStream.on('finish', resolve);
            uploadStream.on('error', reject);
            uploadStream.end(req.file.buffer);
        });

        const photoUrl = `/api/v1/worker/verification/profile-photo/file/${randomName}`;
        
        const user = await User.findByIdAndUpdate(userId, { profileImage: photoUrl }, { new: true });
        if (!user) {
            return res.status(404).json({ statusCode: 404, errorCode: 'USER_NOT_FOUND', message: 'User not found.' });
        }

        if (user.role === 'WORKER') {
            await WorkerProfile.findOneAndUpdate({ userId }, { profilePhotoId: photoUrl });
        }

        await audit(user, 'AUTH_PROFILE_IMAGE_UPDATED', req, { profileImage: photoUrl });
        const workerProfile = user.role === 'WORKER' ? await WorkerProfile.findOne({ userId }) : null;

        return res.status(200).json({
            success: true,
            message: 'Profile photo uploaded successfully.',
            profileImage: photoUrl,
            user: safeUser(user, workerProfile)
        });
    } catch (error) {
        next(error);
    }
};

export const deleteProfileImage=async(req,res,next)=>{
    try {
        const userId = req.user.userId;
        const user = await User.findById(userId);
        if (!user) {
            return res.status(404).json({ statusCode: 404, errorCode: 'USER_NOT_FOUND', message: 'User not found.' });
        }

        if (user.profileImage && user.profileImage.includes('/file/')) {
            const filename = path.basename(user.profileImage);
            const bucket = new mongoose.mongo.GridFSBucket(mongoose.connection.db, {
                bucketName: 'profilePhotos'
            });
            const files = await bucket.find({ filename }).toArray();
            if (files && files.length > 0) {
                try {
                    await bucket.delete(files[0]._id);
                } catch (e) {
                    console.error('Failed deleting GridFS file:', e);
                }
            }
        }

        user.profileImage = null;
        await user.save();

        if (user.role === 'WORKER') {
            await WorkerProfile.findOneAndUpdate({ userId }, { profilePhotoId: null });
        }

        await audit(user, 'AUTH_PROFILE_IMAGE_REMOVED', req);
        const workerProfile = user.role === 'WORKER' ? await WorkerProfile.findOne({ userId }) : null;

        return res.status(200).json({
            success: true,
            message: 'Profile photo removed successfully.',
            profileImage: null,
            user: safeUser(user, workerProfile)
        });
    } catch (error) {
        next(error);
    }
};

export const deleteAccount = async (req, res, next) => {
    try {
        const userId = req.user.userId;
        const user = await User.findById(userId);
        
        if (!user) {
            return res.status(404).json({ success: false, message: 'User not found.' });
        }
        
        if (user.status === 'DELETED') {
            return res.status(400).json({ success: false, message: 'Account is already deleted.' });
        }

        // Anonymize personal info and set to DELETED
        const timestamp = Date.now();
        user.name = 'Deleted User';
        user.email = `deleted_${userId}_${timestamp}@shadowmen.in`;
        user.phone = null; 
        user.passwordHash = undefined;
        user.status = 'DELETED';
        user.deletedAt = new Date();
        user.profileImage = null;
        user.authenticationMethods = [];
        
        await user.save();
        
        if (user.role === 'WORKER') {
            await WorkerProfile.findOneAndUpdate({ userId: user._id }, {
                isPubliclyVisible: false,
                isOnline: false,
                verificationStatus: 'NOT_SUBMITTED'
            });
        }
        
        // Revoke all tokens
        await RefreshToken.updateMany({ userId: user._id }, { isRevoked: true });
        clearSessionCookies(res);
        
        await audit(user, 'AUTH_ACCOUNT_DELETED', req);
        
        return res.status(200).json({ success: true, message: 'Account deleted successfully.' });
    } catch (error) {
        next(error);
    }
};

