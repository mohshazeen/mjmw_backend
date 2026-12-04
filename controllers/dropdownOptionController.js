const DropdownOption = require("../models/DropdownOption");

const DEFAULT_OPTIONS = {
    address: [
        "KANANKE ROAD, WELIPITIYA, WELIGAMA",
        "GODA UDA, WELIPITIYA, WELIGAMA",
        "WELIPITIYA, WELIGAMA",
        "WELIGAMA",
    ],
    gsDivision: [
        "WELIPITIYA",
        "GODA UDA",
        "KANANKE",
        "WELIGAMA",
    ],
};

async function ensureDefaults(type) {
    const count = await DropdownOption.countDocuments({ type });
    if (count === 0 && DEFAULT_OPTIONS[type]) {
        const docs = DEFAULT_OPTIONS[type].map((label) => ({ type, label }));
        await DropdownOption.insertMany(docs, { ordered: false }).catch(() => {});
    }
}

exports.getDropdownOptions = async (req, res) => {
    try {
        const { type } = req.query;

        if (type && ["address", "gsDivision"].includes(type)) {
            await ensureDefaults(type);
            const options = await DropdownOption.find({ type }).sort({ label: 1 });
            return res.status(200).json({ success: true, options });
        }

        await Promise.all([ensureDefaults("address"), ensureDefaults("gsDivision")]);
        const [addresses, gsDivisions] = await Promise.all([
            DropdownOption.find({ type: "address" }).sort({ label: 1 }),
            DropdownOption.find({ type: "gsDivision" }).sort({ label: 1 }),
        ]);

        return res.status(200).json({
            success: true,
            addresses,
            gsDivisions,
        });
    } catch (error) {
        console.error("Get dropdown options error:", error);
        return res.status(500).json({
            success: false,
            message: "Failed to fetch dropdown options",
        });
    }
};

exports.createDropdownOption = async (req, res) => {
    try {
        const { type, label } = req.body;

        if (!["address", "gsDivision"].includes(type)) {
            return res.status(400).json({
                success: false,
                message: "Invalid dropdown type",
            });
        }

        const normalizedLabel = String(label || "").trim().toUpperCase();
        if (!normalizedLabel) {
            return res.status(400).json({
                success: false,
                message: "Option label is required",
            });
        }

        const existing = await DropdownOption.findOne({ type, label: normalizedLabel });
        if (existing) {
            return res.status(409).json({
                success: false,
                message: "This option already exists",
            });
        }

        const option = await DropdownOption.create({
            type,
            label: normalizedLabel,
        });

        return res.status(201).json({
            success: true,
            message: "Option added successfully",
            option,
        });
    } catch (error) {
        console.error("Create dropdown option error:", error);
        return res.status(500).json({
            success: false,
            message: "Failed to add dropdown option",
        });
    }
};

exports.updateDropdownOption = async (req, res) => {
    try {
        const { id } = req.params;
        const normalizedLabel = String(req.body.label || "").trim().toUpperCase();

        if (!normalizedLabel) {
            return res.status(400).json({
                success: false,
                message: "Option label is required",
            });
        }

        const option = await DropdownOption.findById(id);
        if (!option) {
            return res.status(404).json({
                success: false,
                message: "Option not found",
            });
        }

        const duplicate = await DropdownOption.findOne({
            _id: { $ne: id },
            type: option.type,
            label: normalizedLabel,
        });

        if (duplicate) {
            return res.status(409).json({
                success: false,
                message: "Another option with this name already exists",
            });
        }

        option.label = normalizedLabel;
        await option.save();

        return res.status(200).json({
            success: true,
            message: "Option updated successfully",
            option,
        });
    } catch (error) {
        console.error("Update dropdown option error:", error);
        return res.status(500).json({
            success: false,
            message: "Failed to update dropdown option",
        });
    }
};

exports.deleteDropdownOption = async (req, res) => {
    try {
        const { id } = req.params;
        const deleted = await DropdownOption.findByIdAndDelete(id);

        if (!deleted) {
            return res.status(404).json({
                success: false,
                message: "Option not found",
            });
        }

        return res.status(200).json({
            success: true,
            message: "Option deleted successfully",
        });
    } catch (error) {
        console.error("Delete dropdown option error:", error);
        return res.status(500).json({
            success: false,
            message: "Failed to delete dropdown option",
        });
    }
};
