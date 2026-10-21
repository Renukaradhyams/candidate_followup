const db = require('../config/db');
let bcrypt;
try { bcrypt = require('bcryptjs'); } catch(e) { bcrypt = require('bcrypt'); }
const { successRes, errorRes } = require('../utils/response');
const { logAction } = require('../utils/logger');

const getUsers = async (req, res) => {
  try {
    const [rows] = await db.query(`SELECT id, username, role, active, full_name as fullName, email FROM users ORDER BY created_at ASC`);
    const users = rows.map((r) => ({
      id: r.id,
      username: r.username,
      role: r.role,
      active: !!r.active,
      fullName: r.fullName || r.role,
      email: r.email || ''
    }));
    return res.json({ users });
  } catch (err) {
    return res.json({ users: [] });
  }
};

const addUser = async (req, res) => {
  try {
    const { username, password, role, fullName } = req.body;
    if (!username || !password || !role) {
      return errorRes(res, 'Username, password, and role are required', [], 400);
    }

    const hashedPassword = await bcrypt.hash(password.trim(), 10);
    await db.query(
      `INSERT INTO users (username, password, role, full_name, active) VALUES (?, ?, ?, ?, TRUE)
       ON DUPLICATE KEY UPDATE password = VALUES(password), role = VALUES(role), full_name = VALUES(full_name), active = TRUE`,
      [username.trim(), hashedPassword, role, fullName || role]
    );

    await logAction(req.user ? req.user.username : 'Admin', 'ADD_USER', 'SETTINGS', { username, role });

    return res.json({ success: true });
  } catch (err) {
    return errorRes(res, 'Failed to add user', [err.message], 500);
  }
};

const updateUser = async (req, res) => {
  try {
    const { id, username, active, password, role } = req.body;
    if (!id && !username) return errorRes(res, 'User ID or Username is required', [], 400);

    const cleanUsername = (username || '').trim();
    const aliases = [
      cleanUsername.toLowerCase(),
      cleanUsername.toLowerCase().replace(/@bsctextiles\.com$/i, ''),
      `${cleanUsername.toLowerCase()}@bsctextiles.com`
    ];

    const updFields = [];
    const params = [];

    if (active !== undefined) {
      updFields.push('active = ?');
      params.push(active ? 1 : 0);
    }
    if (role) {
      updFields.push('role = ?');
      params.push(role);
    }
    if (password && password.trim()) {
      const hashedPassword = await bcrypt.hash(password.trim(), 10);
      updFields.push('password = ?');
      params.push(hashedPassword);
    }

    if (updFields.length === 0) {
      return res.json({ success: true, message: 'No fields to update' });
    }

    let result;
    if (id) {
      [result] = await db.query(
        `UPDATE users SET ${updFields.join(', ')} WHERE id = ?`,
        [...params, id]
      );
    } else {
      [result] = await db.query(
        `UPDATE users SET ${updFields.join(', ')} 
         WHERE LOWER(TRIM(username)) IN (?) 
            OR (email IS NOT NULL AND LOWER(TRIM(email)) IN (?))`,
        [...params, aliases, aliases]
      );
    }

    if ((!result || result.affectedRows === 0) && password && password.trim()) {
      // If user doesn't exist in users table yet (e.g. was a fallback user), insert them now
      const hashedPassword = await bcrypt.hash(password.trim(), 10);
      const emailVal = cleanUsername.includes('@') ? cleanUsername : `${cleanUsername}@bsctextiles.com`;
      await db.query(
        `INSERT INTO users (username, password, role, full_name, email, active) VALUES (?, ?, ?, ?, ?, ?)
         ON DUPLICATE KEY UPDATE password = VALUES(password), role = VALUES(role), active = VALUES(active)`,
        [cleanUsername, hashedPassword, role || 'Admin', cleanUsername, emailVal, active !== undefined ? (active ? 1 : 0) : 1]
      );
    }

    await logAction(req.user ? req.user.username : 'Admin', 'UPDATE_USER', 'SETTINGS', { id, username: cleanUsername, active, role, passwordUpdated: !!password });

    return res.json({ success: true, message: 'User updated successfully' });
  } catch (err) {
    return errorRes(res, 'Failed to update user', [err.message], 500);
  }
};

const getPageSettings = async (req, res) => {
  try {
    const [rows] = await db.query(`SELECT role_page_key, allowed FROM page_visibility`);
    const settings = {};
    rows.forEach((r) => {
      settings[r.role_page_key] = !!r.allowed;
    });
    return res.json(settings);
  } catch (err) {
    // Log the actual DB error for diagnostics — NEVER silently hide it
    console.error('[getPageSettings ERROR] DB query failed:', err.code, err.message);
    // Return HTTP 200 with empty object to maintain backward API compatibility
    // Frontend (Sidebar.tsx, Settings.tsx) expect {} on failure and use hardcoded defaults
    return res.json({});
  }
};

const savePageSettings = async (req, res) => {
  try {
    const settings = req.body.settings || req.body;
    for (const key of Object.keys(settings)) {
      const [role, pageKey] = key.split('_');
      if (role && pageKey) {
        await db.query(
          `INSERT INTO page_visibility (role_page_key, role, page_key, allowed)
           VALUES (?, ?, ?, ?)
           ON DUPLICATE KEY UPDATE allowed = VALUES(allowed)`,
          [key, role, pageKey, settings[key] ? 1 : 0]
        );
      }
    }

    await logAction(req.user ? req.user.username : 'Admin', 'SAVE_PAGE_SETTINGS', 'SETTINGS', settings);

    return res.json({ success: true });
  } catch (err) {
    return errorRes(res, 'Failed to save page settings', [err.message], 500);
  }
};

const getDesignations = async (req, res) => {
  try {
    const [rows] = await db.query(`SELECT name FROM designations WHERE active = TRUE ORDER BY name ASC`);
    const designations = rows.map((r) => r.name);
    return res.json({ designations });
  } catch (err) {
    return res.json({ designations: [] });
  }
};

const getPublicDesignations = async (req, res) => {
  try {
    // 1. Auto-close filled openings
    const [hiredRows] = await db.query(`
      SELECT designation, COUNT(*) as cnt FROM candidates 
      WHERE LOWER(TRIM(status)) IN ('offer accepted', 'joined', 'offer finalized') 
      GROUP BY designation
    `);
    const [reqRows] = await db.query(`SELECT id, designation, required_count, status FROM manpower_requisitions`);
    
    for (const r of reqRows) {
      const match = hiredRows.find(h => h.designation && h.designation.trim().toLowerCase() === r.designation.trim().toLowerCase());
      const hiredCount = match ? match.cnt : 0;
      if (hiredCount >= r.required_count && r.required_count > 0 && r.status !== 'Filled' && r.status !== 'Closed') {
        await db.query(`UPDATE manpower_requisitions SET status = 'Filled' WHERE id = ?`, [r.id]);
        r.status = 'Filled';
      }
    }

    // 2. Fetch designations that are active AND have open vacancies
    const [rows] = await db.query(`
      SELECT DISTINCT d.name 
      FROM designations d
      LEFT JOIN manpower_requisitions mr ON LOWER(TRIM(d.name)) = LOWER(TRIM(mr.designation))
      WHERE d.active = TRUE 
      AND (mr.status IS NULL OR mr.status = 'Open')
      AND (mr.required_count IS NULL OR mr.required_count > 0)
      ORDER BY d.name ASC
    `);
    
    const designations = rows.map((r) => r.name);
    return res.json({ designations });
  } catch (err) {
    console.error('[Public Designations Error]', err);
    return res.json({ designations: [] });
  }
};

const addDesignation = async (req, res) => {
  try {
    const { name } = req.body;
    if (!name) return errorRes(res, 'Designation name is required', [], 400);

    await db.query(
      `INSERT INTO designations (role_scope, name, active) VALUES ('All', ?, TRUE) ON DUPLICATE KEY UPDATE active = TRUE`,
      [name.trim()]
    );

    await logAction(req.user ? req.user.username : 'Admin', 'ADD_DESIGNATION', 'SETTINGS', { name });

    return res.json({ success: true });
  } catch (err) {
    return errorRes(res, 'Failed to add designation', [err.message], 500);
  }
};

const deleteDesignation = async (req, res) => {
  try {
    const { name } = req.body;
    await db.query(`UPDATE designations SET active = FALSE WHERE name = ?`, [name]);
    await db.query(`DELETE FROM manpower_requisitions WHERE designation = ?`, [name]);

    await logAction(req.user ? req.user.username : 'Admin', 'DELETE_DESIGNATION', 'SETTINGS', { name });

    return res.json({ success: true });
  } catch (err) {
    return errorRes(res, 'Failed to delete designation', [err.message], 500);
  }
};

const getAllInterviewQuestions = async (req, res) => {
  try {
    const [rows] = await db.query(`SELECT * FROM interview_questions WHERE active = TRUE ORDER BY designation, round, q_id ASC`);
    const questions = rows.map((r) => ({
      desig: r.designation,
      round: r.round,
      qId: r.q_id,
      text: r.question,
      type: r.type,
      max: r.max_score,
      options: r.options || ''
    }));
    return res.json({ questions });
  } catch (err) {
    return res.json({ questions: [] });
  }
};

const addInterviewQuestion = async (req, res) => {
  try {
    const { desig, round, text, max } = req.body;
    if (!desig || !round || !text) {
      return errorRes(res, 'Designation, round, and question text are required', [], 400);
    }

    const [countRows] = await db.query(
      `SELECT COUNT(*) as cnt FROM interview_questions WHERE designation = ? AND round = ?`,
      [desig, round]
    );
    const nextQId = countRows[0].cnt + 1;

    await db.query(
      `INSERT INTO interview_questions (designation, round, q_id, question, type, max_score, active)
       VALUES (?, ?, ?, ?, 'score', ?, TRUE)`,
      [desig, round, nextQId, text.trim(), parseInt(max) || 10]
    );

    await logAction(req.user ? req.user.username : 'Admin', 'ADD_INTERVIEW_QUESTION', 'SETTINGS', { desig, round, text });

    return res.json({ success: true });
  } catch (err) {
    return errorRes(res, 'Failed to add interview question', [err.message], 500);
  }
};

const deleteInterviewQuestion = async (req, res) => {
  try {
    const { desig, round, text } = req.body;
    await db.query(
      `UPDATE interview_questions SET active = FALSE WHERE designation = ? AND round = ? AND question = ?`,
      [desig, round, text]
    );

    await logAction(req.user ? req.user.username : 'Admin', 'DELETE_INTERVIEW_QUESTION', 'SETTINGS', { desig, round, text });

    return res.json({ success: true });
  } catch (err) {
    return errorRes(res, 'Failed to delete interview question', [err.message], 500);
  }
};

const changeEmployeeNumber = async (req, res) => {
  try {
    const { oldAppNo, newAppNo } = req.body;
    if (!oldAppNo || !newAppNo) {
      return errorRes(res, 'Both existing and new employee numbers are required', [], 400);
    }
    const cleanOld = String(oldAppNo).trim();
    const cleanNew = String(newAppNo).trim();
    if (!cleanOld || !cleanNew) {
      return errorRes(res, 'Employee numbers cannot be empty', [], 400);
    }
    if (cleanOld === cleanNew) {
      return errorRes(res, 'New employee number must be different from existing employee number', [], 400);
    }

    // Check if oldAppNo exists
    const [candRows] = await db.query(
      `SELECT id, app_no, name, previous_app_no FROM candidates WHERE TRIM(app_no) = ?`,
      [cleanOld]
    );
    if (!candRows || candRows.length === 0) {
      return errorRes(res, `Existing employee number "${cleanOld}" was not found`, [], 404);
    }
    const candName = candRows[0].name;
    const existingPrev = String(candRows[0].previous_app_no || '').trim();
    const updatedPrev = existingPrev ? `${existingPrev}, ${cleanOld}` : cleanOld;

    // Check if newAppNo already exists
    const [existingRows] = await db.query(
      `SELECT id, app_no, name FROM candidates WHERE TRIM(app_no) = ?`,
      [cleanNew]
    );
    if (existingRows && existingRows.length > 0) {
      return errorRes(res, `New employee number "${cleanNew}" is already assigned to ${existingRows[0].name}`, [], 409);
    }

    const connection = await db.getConnection();
    try {
      await connection.beginTransaction();
      await connection.query('SET FOREIGN_KEY_CHECKS = 0');

      // Update candidates with new app_no and previous_app_no
      try {
        await connection.query(
          `UPDATE candidates SET app_no = ?, previous_app_no = ? WHERE TRIM(app_no) = ?`,
          [cleanNew, updatedPrev, cleanOld]
        );
      } catch (err) {}

      // Update employees with new app_no and previous_app_no
      try {
        await connection.query(
          `UPDATE employees SET app_no = ?, previous_app_no = ? WHERE TRIM(app_no) = ?`,
          [cleanNew, updatedPrev, cleanOld]
        );
      } catch (err) {}

      const updateTables = [
        { table: 'selection_offers', col: 'app_no' },
        { table: 'section_allocations', col: 'app_no' },
        { table: 'employee_shifts', col: 'app_no' },
        { table: 'joining_call_desk', col: 'app_no' },
        { table: 'joining_call_history', col: 'app_no' },
        { table: 'interview_schedules', col: 'app_no' },
        { table: 'candidate_activities', col: 'app_no' },
        { table: 'interview_tokens', col: 'app_no' },
        { table: 'hr_evaluations', col: 'app_no' },
        { table: 'selected_candidates', col: 'app_no' },
        { table: 'rejected_candidates', col: 'app_no' },
        { table: 'employee_documents', col: 'app_no' },
        { table: 'batch_group_members', col: 'candidate_app_no' },
        { table: 'batch_attendance', col: 'candidate_app_no' },
        { table: 'audit_logs', col: 'candidate_app_no' },
        { table: 'batch_plans', col: 'batch_leader_app_no' },
        { table: 'batch_plans', col: 'group_leader_app_no' }
      ];

      for (const item of updateTables) {
        try {
          await connection.query(
            `UPDATE \`${item.table}\` SET \`${item.col}\` = ? WHERE TRIM(\`${item.col}\`) = ?`,
            [cleanNew, cleanOld]
          );
        } catch (err) {}
      }

      await connection.query('SET FOREIGN_KEY_CHECKS = 1');
      await connection.commit();

      await logAction(
        req.user ? req.user.username : 'Admin',
        'CHANGE_EMPLOYEE_NUMBER',
        'SETTINGS',
        { oldAppNo: cleanOld, newAppNo: cleanNew, name: candName }
      );

      return res.json({
        success: true,
        message: `Employee number updated from "${cleanOld}" to "${cleanNew}" for ${candName}`,
        oldAppNo: cleanOld,
        newAppNo: cleanNew,
        name: candName
      });
    } catch (err) {
      await connection.rollback();
      try { await connection.query('SET FOREIGN_KEY_CHECKS = 1'); } catch (e) {}
      return errorRes(res, 'Failed to update employee number: ' + err.message, [err.message], 500);
    } finally {
      connection.release();
    }
  } catch (err) {
    return errorRes(res, 'Error processing employee number change: ' + err.message, [err.message], 500);
  }
};

const bulkChangeEmployeeNumber = async (req, res) => {
  try {
    const { changes } = req.body;
    if (!Array.isArray(changes) || changes.length === 0) {
      return errorRes(res, 'No changes provided for bulk update', [], 400);
    }

    const results = [];
    let successCount = 0;
    let failCount = 0;

    for (const item of changes) {
      const cleanOld = String(item.oldAppNo || item.existingAppNo || '').trim();
      const cleanNew = String(item.newAppNo || '').trim();

      if (!cleanOld || !cleanNew) {
        results.push({ oldAppNo: cleanOld, newAppNo: cleanNew, success: false, error: 'Both existing and new numbers required' });
        failCount++;
        continue;
      }
      if (cleanOld === cleanNew) {
        results.push({ oldAppNo: cleanOld, newAppNo: cleanNew, success: false, error: 'New number is identical to existing number' });
        failCount++;
        continue;
      }

      // Check old exists
      const [candRows] = await db.query(
        `SELECT id, app_no, name, previous_app_no FROM candidates WHERE TRIM(app_no) = ?`,
        [cleanOld]
      );
      if (!candRows || candRows.length === 0) {
        results.push({ oldAppNo: cleanOld, newAppNo: cleanNew, success: false, error: `Employee "${cleanOld}" not found` });
        failCount++;
        continue;
      }
      const candName = candRows[0].name;
      const existingPrev = String(candRows[0].previous_app_no || '').trim();
      const updatedPrev = existingPrev ? `${existingPrev}, ${cleanOld}` : cleanOld;

      // Check new does not exist
      const [existingRows] = await db.query(
        `SELECT id, app_no, name FROM candidates WHERE TRIM(app_no) = ?`,
        [cleanNew]
      );
      if (existingRows && existingRows.length > 0) {
        results.push({ oldAppNo: cleanOld, newAppNo: cleanNew, name: candName, success: false, error: `New number "${cleanNew}" already used by ${existingRows[0].name}` });
        failCount++;
        continue;
      }

      const connection = await db.getConnection();
      try {
        await connection.beginTransaction();
        await connection.query('SET FOREIGN_KEY_CHECKS = 0');

        // Update candidates with new app_no and previous_app_no
        try {
          await connection.query(
            `UPDATE candidates SET app_no = ?, previous_app_no = ? WHERE TRIM(app_no) = ?`,
            [cleanNew, updatedPrev, cleanOld]
          );
        } catch (e) {}

        // Update employees with new app_no and previous_app_no
        try {
          await connection.query(
            `UPDATE employees SET app_no = ?, previous_app_no = ? WHERE TRIM(app_no) = ?`,
            [cleanNew, updatedPrev, cleanOld]
          );
        } catch (e) {}

        const updateTables = [
          { table: 'selection_offers', col: 'app_no' },
          { table: 'section_allocations', col: 'app_no' },
          { table: 'employee_shifts', col: 'app_no' },
          { table: 'joining_call_desk', col: 'app_no' },
          { table: 'joining_call_history', col: 'app_no' },
          { table: 'interview_schedules', col: 'app_no' },
          { table: 'candidate_activities', col: 'app_no' },
          { table: 'interview_tokens', col: 'app_no' },
          { table: 'hr_evaluations', col: 'app_no' },
          { table: 'selected_candidates', col: 'app_no' },
          { table: 'rejected_candidates', col: 'app_no' },
          { table: 'employee_documents', col: 'app_no' },
          { table: 'batch_group_members', col: 'candidate_app_no' },
          { table: 'batch_attendance', col: 'candidate_app_no' },
          { table: 'audit_logs', col: 'candidate_app_no' },
          { table: 'batch_plans', col: 'batch_leader_app_no' },
          { table: 'batch_plans', col: 'group_leader_app_no' }
        ];

        for (const t of updateTables) {
          try {
            await connection.query(
              `UPDATE \`${t.table}\` SET \`${t.col}\` = ? WHERE TRIM(\`${t.col}\`) = ?`,
              [cleanNew, cleanOld]
            );
          } catch (e) {}
        }

        await connection.query('SET FOREIGN_KEY_CHECKS = 1');
        await connection.commit();

        results.push({ oldAppNo: cleanOld, newAppNo: cleanNew, name: candName, success: true });
        successCount++;
      } catch (err) {
        await connection.rollback();
        try { await connection.query('SET FOREIGN_KEY_CHECKS = 1'); } catch (e) {}
        results.push({ oldAppNo: cleanOld, newAppNo: cleanNew, name: candName, success: false, error: err.message });
        failCount++;
      } finally {
        connection.release();
      }
    }

    await logAction(
      req.user ? req.user.username : 'Admin',
      'BULK_CHANGE_EMPLOYEE_NUMBER',
      'SETTINGS',
      { total: changes.length, successCount, failCount }
    );

    return res.json({
      success: true,
      total: changes.length,
      successCount,
      failCount,
      results
    });
  } catch (err) {
    return errorRes(res, 'Error processing bulk employee number change: ' + err.message, [err.message], 500);
  }
};

module.exports = {
  getUsers,
  addUser,
  updateUser,
  getPageSettings,
  savePageSettings,
  getDesignations,
  getPublicDesignations,
  addDesignation,
  deleteDesignation,
  getAllInterviewQuestions,
  addInterviewQuestion,
  deleteInterviewQuestion,
  changeEmployeeNumber,
  bulkChangeEmployeeNumber
};
