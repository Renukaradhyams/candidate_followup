/**
 * Reset / Set Admin Password Script
 * Usage: node reset_admin_password.js
 */
const path = require('path');
const dotenv = require('dotenv');

// Load environment variables
dotenv.config({ path: path.join(__dirname, '../.env') });
dotenv.config({ path: path.join(__dirname, '../../.env') });
dotenv.config({ path: path.join(__dirname, '../../../.env') });

const db = require('../config/db');
let bcrypt;
try { bcrypt = require('bcryptjs'); } catch (e) { bcrypt = require('bcrypt'); }

async function resetAdminPassword() {
  const newPassword = process.argv[2] || 'Btplsmg@2026';
  console.log(`Setting admin password to: ${newPassword}...`);

  try {
    const hashedPassword = await bcrypt.hash(newPassword, 10);

    const adminUsernames = ['admin', 'admin@bsctextiles.com'];

    for (const u of adminUsernames) {
      await db.query(
        `INSERT INTO users (username, password, role, full_name, active)
         VALUES (?, ?, 'Admin', 'System Administrator', TRUE)
         ON DUPLICATE KEY UPDATE password = VALUES(password), active = TRUE`,
        [u, hashedPassword]
      );
    }

    // Also update any other users with role Admin or Super Admin
    await db.query(
      `UPDATE users SET password = ? WHERE role IN ('Admin', 'Super Admin')`,
      [hashedPassword]
    );

    console.log(`✓ Success: Admin password has been updated to "${newPassword}" for all admin accounts!`);
    process.exit(0);
  } catch (err) {
    console.error('Failed to update admin password in database:', err.message);
    process.exit(1);
  }
}

resetAdminPassword();
