require("dotenv").config();
const dns = require("node:dns");
const mongoose = require("mongoose");
const bcrypt = require("bcryptjs");
const User = require("../models/User");

const ADMIN_NAME = process.env.SEED_ADMIN_NAME || "MJMW Admin";
const ADMIN_EMAIL = (process.env.SEED_ADMIN_EMAIL || "admin@mjmw.lk").toLowerCase().trim();
const ADMIN_PASSWORD = process.env.SEED_ADMIN_PASSWORD || "mjmw@2026";
const ADMIN_ROLE = process.env.SEED_ADMIN_ROLE || "admin";

async function seedAdmin() {
    dns.setServers(["1.1.1.1", "8.8.8.8"]);

    await mongoose.connect(process.env.MONGO_URI);
    console.log("MongoDB connected");

    try {
        const existing = await User.findOne({ email: ADMIN_EMAIL });

        if (!existing) {
            const hashedPassword = await bcrypt.hash(ADMIN_PASSWORD, 12);

            await User.create({
                name: ADMIN_NAME,
                email: ADMIN_EMAIL,
                password: hashedPassword,
                role: ADMIN_ROLE,
                isSuspended: false
            });

            console.log(`Seeded user: ${ADMIN_EMAIL} (role: ${ADMIN_ROLE})`);
        } else {
            console.log(`User already exists: ${ADMIN_EMAIL} (role: ${existing.role})`);
        }
    } finally {
        await mongoose.disconnect();
    }
}

if (require.main === module) {
    seedAdmin()
        .then(() => process.exit(0))
        .catch((err) => {
            console.error("Seed admin failed:", err.message);
            process.exit(1);
        });
}

module.exports = seedAdmin;
