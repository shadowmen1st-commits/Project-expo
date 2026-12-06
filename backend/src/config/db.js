import mongoose from 'mongoose';
import config from './env.js';

let mongoServer;

export function resolveDatabaseConnectionConfig({
    nodeEnv = config.NODE_ENV,
    mongoUri = config.MONGODB_URI,
    dbName = process.env.DB_NAME,
    isRenderRuntime = Boolean(process.env.RENDER || process.env.RENDER_SERVICE_ID || process.env.RENDER_EXTERNAL_URL),
} = {}) {
    const effectiveEnv = isRenderRuntime && nodeEnv === 'development' ? 'production' : nodeEnv;
    if (effectiveEnv === 'development') {
        let target;
        try {
            target = new URL(mongoUri || '');
        } catch {
            throw new Error('Development mode requires a local MongoDB URI for shadowmen_dev.');
        }

        const localHosts = new Set(['localhost', '127.0.0.1', '[::1]']);
        const databaseName = decodeURIComponent(target.pathname.replace(/^\/+/, ''));
        if (
            target.protocol !== 'mongodb:'
            || !localHosts.has(target.hostname)
            || target.username
            || target.password
            || databaseName !== 'shadowmen_dev'
            || dbName !== 'shadowmen_dev'
        ) {
            throw new Error('Development mode only permits the credential-free loopback shadowmen_dev database.');
        }

        return {
            uri: mongoUri,
            options: {
                dbName: 'shadowmen_dev',
                serverSelectionTimeoutMS: 5000,
            },
        };
    }

    if (!mongoUri || typeof mongoUri !== 'string' || !mongoUri.trim()) {
        throw new Error(`MongoDB URI is required when running in ${nodeEnv} mode (set MONGODB_URI).`);
    }

    const trimmedUri = mongoUri.trim();
    const options = { serverSelectionTimeoutMS: 10000 };
    if (dbName && dbName.trim()) {
        options.dbName = dbName.trim();
    }

    return { uri: trimmedUri, options };
}

export const connectDB = async () => {
    try {
        mongoose.set('strictQuery', true);

        if (config.NODE_ENV === 'test') {
            const { MongoMemoryReplSet } = await import('mongodb-memory-server');
            mongoServer = await MongoMemoryReplSet.create({ replSet: { count: 1 } });
            const uri = mongoServer.getUri();
            await mongoose.connect(uri);
            // Financial tests must not race first transactions against background index creation.
            await Promise.all(Object.values(mongoose.models).map((model) => model.init()));
            console.log('MongoDB Memory ReplSet successfully connected for testing.');
        } else {
            const { uri, options } = resolveDatabaseConnectionConfig({
                nodeEnv: config.NODE_ENV,
                mongoUri: config.MONGODB_URI,
                dbName: process.env.DB_NAME,
            });

            try {
                await mongoose.connect(uri, options);
                const host = mongoose.connection.host || 'MongoDB Atlas';
                console.log(`✅ MongoDB Connected to database: ${mongoose.connection.name} (host: ${host}, NODE_ENV: ${config.NODE_ENV})`);
            } catch (err) {
                if (config.NODE_ENV === 'development') {
                    throw new Error('Configured development MongoDB connection failed; refusing database fallback.');
                }
                if (config.NODE_ENV === 'production') {
                    throw new Error(`Production MongoDB connection failed: ${err.message}`);
                }
                throw err;
            }
        }
    }
    catch (error) {
        console.error('MongoDB connection failed:', error);
        process.exit(1);
    }
};

export const disconnectDB = async () => {
    await mongoose.disconnect();
    if (mongoServer) {
        await mongoServer.stop();
    }
};
