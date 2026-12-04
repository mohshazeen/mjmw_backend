const mongoose = require("mongoose");

const dropdownOptionSchema = new mongoose.Schema(
    {
        type: {
            type: String,
            enum: ["address", "gsDivision"],
            required: true,
            index: true,
        },
        label: {
            type: String,
            required: true,
            trim: true,
            uppercase: true,
        },
    },
    { timestamps: true }
);

dropdownOptionSchema.index({ type: 1, label: 1 }, { unique: true });

module.exports = mongoose.model("DropdownOption", dropdownOptionSchema);
