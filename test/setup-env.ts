// Environment for e2e tests: set before the app modules are imported.
process.env.NODE_ENV = 'test';
process.env.LOG_LEVEL = 'silent';
process.env.DATABASE_URL = 'postgres://unused:unused@localhost:5432/unused';
process.env.JWT_ACCESS_SECRET = 'test-access-secret-test-access-secret-0123';
process.env.OTP_SECRET = 'test-otp-secret-test-otp-secret-test-0123456';
process.env.S3_ACCESS_KEY_ID = 'unused';
process.env.S3_SECRET_ACCESS_KEY = 'unused';
