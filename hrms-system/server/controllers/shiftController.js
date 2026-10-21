const db = require('../config/db');

// Helper response functions
const errorRes = (res, message, errors = [], status = 400) => {
  return res.status(status).json({ success: false, message, error: message, errors });
};

// ── GET ALL SHIFTS ──────────────────────────────────────────
const getShifts = async (req, res) => {
  try {
    const [rows] = await db.query(
      `SELECT * FROM shifts ORDER BY active DESC, shift_code ASC`
    );
    return res.json({ success: true, shifts: rows || [] });
  } catch (err) {
    return errorRes(res, 'Failed to fetch shifts: ' + err.message, [err.message], 500);
  }
};

// ── ADD NEW SHIFT ───────────────────────────────────────────
const addShift = async (req, res) => {
  try {
    const { shiftCode, shiftName, shiftTimings, description } = req.body;
    if (!shiftCode || !shiftTimings) {
      return errorRes(res, 'Shift Code (e.g. MEN1) and Shift Timings (e.g. 10:00 to 21:00) are required', [], 400);
    }

    const cleanCode = String(shiftCode).trim().toUpperCase();
    const cleanTimings = String(shiftTimings).trim();
    const cleanName = shiftName ? String(shiftName).trim() : cleanCode;
    const cleanDesc = description ? String(description).trim() : '';

    // Check duplicate shift code
    const [existing] = await db.query(
      `SELECT id FROM shifts WHERE UPPER(TRIM(shift_code)) = ?`,
      [cleanCode]
    );
    if (existing && existing.length > 0) {
      return errorRes(res, `Shift Code "${cleanCode}" already exists`, [], 409);
    }

    const [result] = await db.query(
      `INSERT INTO shifts (shift_code, shift_name, shift_timings, description, active)
       VALUES (?, ?, ?, ?, TRUE)`,
      [cleanCode, cleanName, cleanTimings, cleanDesc]
    );

    return res.status(201).json({
      success: true,
      message: `Shift ${cleanCode} created successfully`,
      shift: {
        id: result.insertId,
        shift_code: cleanCode,
        shift_name: cleanName,
        shift_timings: cleanTimings,
        description: cleanDesc,
        active: 1
      }
    });
  } catch (err) {
    return errorRes(res, 'Failed to create shift: ' + err.message, [err.message], 500);
  }
};

// ── UPDATE SHIFT ────────────────────────────────────────────
const updateShift = async (req, res) => {
  try {
    const { id } = req.params;
    const { shiftCode, shiftName, shiftTimings, description, active } = req.body;

    if (!id) {
      return errorRes(res, 'Shift ID is required', [], 400);
    }

    const [rows] = await db.query(`SELECT * FROM shifts WHERE id = ?`, [id]);
    if (!rows || rows.length === 0) {
      return errorRes(res, 'Shift not found', [], 404);
    }

    const current = rows[0];
    const newCode = shiftCode ? String(shiftCode).trim().toUpperCase() : current.shift_code;
    const newName = shiftName !== undefined ? String(shiftName).trim() : current.shift_name;
    const newTimings = shiftTimings !== undefined ? String(shiftTimings).trim() : current.shift_timings;
    const newDesc = description !== undefined ? String(description).trim() : current.description;
    const newActive = active !== undefined ? (active ? 1 : 0) : current.active;

    // Check duplicate code if changed
    if (newCode !== current.shift_code) {
      const [dup] = await db.query(
        `SELECT id FROM shifts WHERE UPPER(TRIM(shift_code)) = ? AND id != ?`,
        [newCode, id]
      );
      if (dup && dup.length > 0) {
        return errorRes(res, `Shift code "${newCode}" already in use by another shift`, [], 409);
      }
    }

    await db.query(
      `UPDATE shifts SET shift_code = ?, shift_name = ?, shift_timings = ?, description = ?, active = ? WHERE id = ?`,
      [newCode, newName, newTimings, newDesc, newActive, id]
    );

    // If shift code changed or timings changed, update associated employee_shifts
    if (newCode !== current.shift_code || newTimings !== current.shift_timings) {
      try {
        await db.query(
          `UPDATE employee_shifts SET shift_code = ?, shift_timings = ? WHERE shift_code = ?`,
          [newCode, newTimings, current.shift_code]
        );
      } catch (e) {}
    }

    return res.json({
      success: true,
      message: `Shift ${newCode} updated successfully`,
      shift: {
        id,
        shift_code: newCode,
        shift_name: newName,
        shift_timings: newTimings,
        description: newDesc,
        active: newActive
      }
    });
  } catch (err) {
    return errorRes(res, 'Failed to update shift: ' + err.message, [err.message], 500);
  }
};

// ── DELETE SHIFT ────────────────────────────────────────────
const deleteShift = async (req, res) => {
  try {
    const id = req.params.id || req.body.id;
    if (!id) {
      return errorRes(res, 'Shift ID required', [], 400);
    }

    const [rows] = await db.query(`SELECT shift_code FROM shifts WHERE id = ?`, [id]);
    if (!rows || rows.length === 0) {
      return errorRes(res, 'Shift not found', [], 404);
    }
    const shiftCode = rows[0].shift_code;

    await db.query(`DELETE FROM shifts WHERE id = ?`, [id]);

    return res.json({
      success: true,
      message: `Shift ${shiftCode} deleted successfully`
    });
  } catch (err) {
    return errorRes(res, 'Failed to delete shift: ' + err.message, [err.message], 500);
  }
};

// ── GET SHIFT ASSIGNER EMPLOYEES (JOINED STORE DIRECTORY ONLY) ────────
const getShiftAssignerEmployees = async (req, res) => {
  try {
    // Only Joined Store Directory employees
    const [rows] = await db.query(`
      SELECT 
        c.id, 
        c.app_no as appNo, 
        c.name, 
        c.phone, 
        c.email, 
        c.gender,
        c.department, 
        COALESCE(sa.section, c.section, '') as section, 
        c.designation as desig,
        c.photo_url as photoUrl, 
        c.status, 
        COALESCE(so.actual_doj, c.offered_doj) as doj,
        es.shift_code as shiftCode, 
        COALESCE(es.shift_timings, s.shift_timings, '') as shiftTimings, 
        COALESCE(s.shift_name, '') as shiftName,
        es.assigned_by as assignedBy, 
        es.updated_at as shiftAssignedAt
      FROM candidates c
      LEFT JOIN selection_offers so ON c.app_no = so.app_no
      LEFT JOIN section_allocations sa ON c.app_no = sa.app_no
      LEFT JOIN employee_shifts es ON c.app_no = es.app_no
      LEFT JOIN shifts s ON es.shift_code = s.shift_code
      WHERE (LOWER(TRIM(c.status)) IN ('successfully joined store', 'joined store')
         OR LOWER(TRIM(c.status)) LIKE '%joined store%'
         OR LOWER(TRIM(so.status)) IN ('successfully joined store', 'joined store')
         OR LOWER(TRIM(so.status)) LIKE '%joined store%')
      GROUP BY c.app_no
      ORDER BY LOWER(c.name) ASC
    `);

    // Fetch all active shifts for selection
    const [shifts] = await db.query(
      `SELECT * FROM shifts WHERE active = 1 ORDER BY shift_code ASC`
    );

    return res.json({
      success: true,
      employees: rows || [],
      shifts: shifts || []
    });
  } catch (err) {
    return errorRes(res, 'Failed to fetch shift assigner employees: ' + err.message, [err.message], 500);
  }
};

// ── ASSIGN SHIFT TO SINGLE EMPLOYEE ─────────────────────────
const assignShift = async (req, res) => {
  try {
    const { appNo, employeeName, shiftCode, shiftTimings, department, section, assignedBy } = req.body;
    if (!appNo || !shiftCode) {
      return errorRes(res, 'Employee number and Shift code are required', [], 400);
    }

    const cleanAppNo = String(appNo).trim();
    const cleanShiftCode = String(shiftCode).trim().toUpperCase();

    // Verify shift exists and fetch timing if not passed
    let timings = shiftTimings;
    let shiftName = '';
    const [sRows] = await db.query(`SELECT shift_code, shift_name, shift_timings FROM shifts WHERE UPPER(TRIM(shift_code)) = ?`, [cleanShiftCode]);
    if (sRows && sRows.length > 0) {
      timings = timings || sRows[0].shift_timings;
      shiftName = sRows[0].shift_name;
    }

    const cleanName = employeeName || cleanAppNo;
    const cleanDept = department || '';
    const cleanSection = section || '';
    const cleanBy = assignedBy || (req.user ? req.user.username : 'HR');

    // Upsert into employee_shifts
    await db.query(`
      INSERT INTO employee_shifts (app_no, employee_name, shift_code, shift_timings, department, section, assigned_by)
      VALUES (?, ?, ?, ?, ?, ?, ?)
      ON DUPLICATE KEY UPDATE
        employee_name = VALUES(employee_name),
        shift_code = VALUES(shift_code),
        shift_timings = VALUES(shift_timings),
        department = VALUES(department),
        section = VALUES(section),
        assigned_by = VALUES(assigned_by),
        updated_at = NOW()
    `, [cleanAppNo, cleanName, cleanShiftCode, timings || '', cleanDept, cleanSection, cleanBy]);

    // Also sync to candidates & employees
    try {
      await db.query(`UPDATE candidates SET assigned_shift = ? WHERE TRIM(app_no) = ?`, [cleanShiftCode, cleanAppNo]);
    } catch (e) {}
    try {
      await db.query(`UPDATE employees SET shift = ? WHERE TRIM(app_no) = ?`, [cleanShiftCode, cleanAppNo]);
    } catch (e) {}

    return res.json({
      success: true,
      message: `Shift "${cleanShiftCode}" successfully assigned to ${cleanName}`,
      assignment: {
        appNo: cleanAppNo,
        shiftCode: cleanShiftCode,
        shiftTimings: timings,
        shiftName
      }
    });
  } catch (err) {
    return errorRes(res, 'Failed to assign shift: ' + err.message, [err.message], 500);
  }
};

// ── BULK ASSIGN SHIFT ───────────────────────────────────────
const bulkAssignShift = async (req, res) => {
  try {
    const { employees, shiftCode, shiftTimings, assignedBy } = req.body;
    if (!Array.isArray(employees) || employees.length === 0) {
      return errorRes(res, 'No employees selected for bulk assignment', [], 400);
    }
    if (!shiftCode) {
      return errorRes(res, 'Shift code is required', [], 400);
    }

    const cleanShiftCode = String(shiftCode).trim().toUpperCase();
    let timings = shiftTimings;
    let shiftName = '';
    const [sRows] = await db.query(`SELECT shift_code, shift_name, shift_timings FROM shifts WHERE UPPER(TRIM(shift_code)) = ?`, [cleanShiftCode]);
    if (sRows && sRows.length > 0) {
      timings = timings || sRows[0].shift_timings;
      shiftName = sRows[0].shift_name;
    }

    const cleanBy = assignedBy || (req.user ? req.user.username : 'HR');
    let count = 0;

    for (const emp of employees) {
      const appNo = String(emp.appNo || emp.app_no || '').trim();
      if (!appNo) continue;
      const empName = emp.name || emp.employeeName || appNo;
      const dept = emp.department || '';
      const sec = emp.section || '';

      await db.query(`
        INSERT INTO employee_shifts (app_no, employee_name, shift_code, shift_timings, department, section, assigned_by)
        VALUES (?, ?, ?, ?, ?, ?, ?)
        ON DUPLICATE KEY UPDATE
          employee_name = VALUES(employee_name),
          shift_code = VALUES(shift_code),
          shift_timings = VALUES(shift_timings),
          department = VALUES(department),
          section = VALUES(section),
          assigned_by = VALUES(assigned_by),
          updated_at = NOW()
      `, [appNo, empName, cleanShiftCode, timings || '', dept, sec, cleanBy]);

      try {
        await db.query(`UPDATE candidates SET assigned_shift = ? WHERE TRIM(app_no) = ?`, [cleanShiftCode, appNo]);
      } catch (e) {}
      try {
        await db.query(`UPDATE employees SET shift = ? WHERE TRIM(app_no) = ?`, [cleanShiftCode, appNo]);
      } catch (e) {}

      count++;
    }

    return res.json({
      success: true,
      message: `Successfully allocated shift "${cleanShiftCode}" to ${count} employees`,
      count,
      shiftCode: cleanShiftCode,
      shiftTimings: timings,
      shiftName
    });
  } catch (err) {
    return errorRes(res, 'Bulk assign shift error: ' + err.message, [err.message], 500);
  }
};

// ── REMOVE SHIFT ASSIGNMENT ─────────────────────────────────
const removeShift = async (req, res) => {
  try {
    const { appNos, appNo } = req.body;
    const targetNos = Array.isArray(appNos) ? appNos : (appNo ? [appNo] : []);
    if (targetNos.length === 0) {
      return errorRes(res, 'No employees specified to remove shift', [], 400);
    }

    for (const no of targetNos) {
      const clean = String(no).trim();
      await db.query(`DELETE FROM employee_shifts WHERE TRIM(app_no) = ?`, [clean]);
      try {
        await db.query(`UPDATE candidates SET assigned_shift = NULL WHERE TRIM(app_no) = ?`, [clean]);
      } catch (e) {}
      try {
        await db.query(`UPDATE employees SET shift = NULL WHERE TRIM(app_no) = ?`, [clean]);
      } catch (e) {}
    }

    return res.json({
      success: true,
      message: `Shift allocation removed for ${targetNos.length} employee(s)`
    });
  } catch (err) {
    return errorRes(res, 'Failed to remove shift: ' + err.message, [err.message], 500);
  }
};

module.exports = {
  getShifts,
  addShift,
  updateShift,
  deleteShift,
  getShiftAssignerEmployees,
  assignShift,
  bulkAssignShift,
  removeShift
};
