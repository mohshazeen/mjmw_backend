const express = require("express");
const router = express.Router();

const { protect } = require("../middleware/authMiddleware");
const { authorizeRoles } = require("../middleware/roleMiddleware");
const {
    getDropdownOptions,
    createDropdownOption,
    updateDropdownOption,
    deleteDropdownOption,
} = require("../controllers/dropdownOptionController");

router.get("/", protect, getDropdownOptions);
router.post("/", protect, authorizeRoles("superadmin"), createDropdownOption);
router.put("/:id", protect, authorizeRoles("superadmin"), updateDropdownOption);
router.delete("/:id", protect, authorizeRoles("superadmin"), deleteDropdownOption);

module.exports = router;
