const mongoose = require("mongoose");

const userSchema = new mongoose.Schema(
    {
        name: { type: String, required: true },

        email: {
            type: String,
            required: true,
            unique: true,
            lowercase: true
        },

        password: {
            type: String,
            required: true,
            minlength: 8
        },

        role: {
            type: String,
            enum: ["ultrasuperadmin", "superadmin", "admin", "cashier"],
            default: "admin"
        },

        isSuspended: {
            type: Boolean,
            default: false
        },

        suspendedAt: {
            type: Date,
            default: null
        },

        suspendedReason: {
            type: String,
            default: ""
        },

        phone: {
            type: String,
            trim: true
        },

        loginOtp: {
            type: String
        },

        loginOtpExpires: {
            type: Date
        },

        otpAttempts: {
            type: Number,
            default: 0
        },

        failedLoginAttempts: {
            type: Number,
            default: 0
        },

        lockUntil: Date,

        resetPasswordToken: String,
        resetPasswordExpire: Date,

        resetPasswordOtp: {
            type: String
        },

        resetPasswordOtpExpires: {
            type: Date
        },

        resetOtpAttempts: {
            type: Number,
            default: 0
        },

        refreshToken: String
    },
    { timestamps: true }
);

module.exports = mongoose.model("User", userSchema);