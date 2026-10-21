import React, { useState, useEffect, useCallback, useMemo } from 'react';
import { useNavigate } from 'react-router-dom';
import Sidebar from '../components/Sidebar';
import Topbar from '../components/Topbar';
import ToastContainer, { showToast } from '../components/Toast';
import { API, Auth, UserSession } from '../services/api';
import MetricCard from '../components/ui/MetricCard';
import { 
  Clock, Users, CheckCircle, AlertCircle, Search, Filter, Download, 
  Settings, RefreshCw, CheckSquare, Square, X, Check, ArrowRight, Store, Calendar, FileSpreadsheet
} from 'lucide-react';
import * as XLSX from 'xlsx';
import { BSC_DEPARTMENTS, getUniqueDepartments } from '../utils/bscDepartments';

export default function ShiftAssignerPage() {
  const navigate = useNavigate();
  const [session, setSession] = useState<UserSession | null>(null);
  const [sidebarOpen, setSidebarOpen] = useState(false);

  const [employees, setEmployees] = useState<any[]>([]);
  const [shifts, setShifts] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [savingShift, setSavingShift] = useState(false);

  // Filters & Search
  const [searchQuery, setSearchQuery] = useState('');
  const [deptFilter, setDeptFilter] = useState('All');
  const [sectionFilter, setSectionFilter] = useState('All');
  const [shiftFilter, setShiftFilter] = useState('All');

  // Multi-selection for bulk action
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [bulkModalOpen, setBulkModalOpen] = useState(false);
  const [bulkSelectedShift, setBulkSelectedShift] = useState('');

  // Load Joined Store Directory employees and shifts
  const loadData = useCallback(async () => {
    try {
      setLoading(true);
      const [empRes, shiftRes] = await Promise.all([
        API.getShiftAssignerEmployees(),
        API.getShifts()
      ]);

      if (empRes && empRes.employees) {
        setEmployees(empRes.employees);
      }
      if (shiftRes && shiftRes.shifts) {
        setShifts(shiftRes.shifts);
      }
    } catch (err: any) {
      showToast('Error loading shift assigner: ' + err.message, 'error');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!Auth.check()) {
      navigate('/login', { replace: true });
      return;
    }
    const sess = Auth.get();
    setSession(sess);
    loadData();
  }, [navigate, loadData]);

  // Unique departments & sections for filters
  const departments = useMemo(() => {
    const list = employees.map(e => e.department).filter(Boolean);
    return getUniqueDepartments([...BSC_DEPARTMENTS, ...list]);
  }, [employees]);

  const sections = useMemo(() => {
    const secSet = new Set<string>();
    employees.forEach(e => {
      if (e.section && e.section.trim()) secSet.add(e.section.trim());
    });
    return Array.from(secSet).sort();
  }, [employees]);

  // Active Shifts map (code -> shift object)
  const shiftMap = useMemo(() => {
    const map: Record<string, any> = {};
    shifts.forEach(s => {
      if (s.shift_code) {
        map[s.shift_code.toUpperCase()] = s;
      }
    });
    return map;
  }, [shifts]);

  // Filtered employees
  const filteredEmployees = useMemo(() => {
    return employees.filter(e => {
      // Department filter
      if (deptFilter !== 'All' && (e.department || '').toLowerCase().trim() !== deptFilter.toLowerCase().trim()) {
        return false;
      }
      // Section filter
      if (sectionFilter !== 'All' && (e.section || '').toLowerCase().trim() !== sectionFilter.toLowerCase().trim()) {
        return false;
      }
      // Shift filter
      if (shiftFilter !== 'All') {
        if (shiftFilter === 'UNASSIGNED') {
          if (e.shiftCode && e.shiftCode.trim()) return false;
        } else if (shiftFilter === 'ASSIGNED') {
          if (!e.shiftCode || !e.shiftCode.trim()) return false;
        } else {
          if ((e.shiftCode || '').toUpperCase().trim() !== shiftFilter.toUpperCase().trim()) {
            return false;
          }
        }
      }
      // Search query
      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase();
        const appNo = (e.appNo || '').toLowerCase();
        const name = (e.name || '').toLowerCase();
        const phone = (e.phone || '').toLowerCase();
        const desig = (e.desig || '').toLowerCase();
        const dept = (e.department || '').toLowerCase();
        const sec = (e.section || '').toLowerCase();
        const shift = (e.shiftCode || '').toLowerCase();
        if (!appNo.includes(q) && !name.includes(q) && !phone.includes(q) && !desig.includes(q) && !dept.includes(q) && !sec.includes(q) && !shift.includes(q)) {
          return false;
        }
      }
      return true;
    });
  }, [employees, deptFilter, sectionFilter, shiftFilter, searchQuery]);

  // Metrics
  const stats = useMemo(() => {
    const total = employees.length;
    const allocated = employees.filter(e => e.shiftCode && e.shiftCode.trim()).length;
    const pending = total - allocated;
    const activeShiftsCount = shifts.filter(s => s.active !== 0 && s.active !== false).length;
    return { total, allocated, pending, activeShiftsCount };
  }, [employees, shifts]);

  // Single shift assignment change
  const handleSingleAssign = async (employee: any, shiftCode: string) => {
    try {
      if (!shiftCode) {
        // Remove shift
        const res = await API.removeShift({ appNo: employee.appNo });
        if (res && res.success) {
          showToast(`Shift removed for ${employee.name}`, 'info');
          setEmployees(prev => prev.map(item => item.appNo === employee.appNo ? { ...item, shiftCode: '', shiftTimings: '', shiftName: '' } : item));
        }
        return;
      }

      const targetShift = shiftMap[shiftCode.toUpperCase()];
      const timings = targetShift ? targetShift.shift_timings : '';
      const sName = targetShift ? targetShift.shift_name : '';

      const res = await API.assignShift({
        appNo: employee.appNo,
        employeeName: employee.name,
        shiftCode,
        shiftTimings: timings,
        department: employee.department,
        section: employee.section,
        assignedBy: session?.fullName || session?.username || 'HR'
      });

      if (res && res.success) {
        showToast(`Shift ${shiftCode} assigned to ${employee.name}!`, 'success');
        setEmployees(prev => prev.map(item => item.appNo === employee.appNo ? {
          ...item,
          shiftCode,
          shiftTimings: timings,
          shiftName: sName
        } : item));
      } else {
        showToast(res?.message || 'Failed to assign shift', 'error');
      }
    } catch (err: any) {
      showToast('Error: ' + err.message, 'error');
    }
  };

  // Toggle selection
  const handleToggleSelectAll = () => {
    if (selectedIds.length === filteredEmployees.length) {
      setSelectedIds([]);
    } else {
      setSelectedIds(filteredEmployees.map(e => e.appNo));
    }
  };

  const handleToggleSelectOne = (appNo: string) => {
    setSelectedIds(prev => 
      prev.includes(appNo) ? prev.filter(id => id !== appNo) : [...prev, appNo]
    );
  };

  // Bulk shift assignment
  const handleExecuteBulkAssign = async () => {
    if (selectedIds.length === 0 || !bulkSelectedShift) {
      showToast('Select employees and a shift first', 'error');
      return;
    }
    try {
      setSavingShift(true);
      const selectedEmps = employees.filter(e => selectedIds.includes(e.appNo));
      const targetShift = shiftMap[bulkSelectedShift.toUpperCase()];
      const timings = targetShift ? targetShift.shift_timings : '';
      const sName = targetShift ? targetShift.shift_name : '';

      const res = await API.bulkAssignShift({
        employees: selectedEmps.map(e => ({
          appNo: e.appNo,
          name: e.name,
          department: e.department,
          section: e.section
        })),
        shiftCode: bulkSelectedShift,
        shiftTimings: timings,
        assignedBy: session?.fullName || session?.username || 'HR'
      });

      if (res && res.success) {
        showToast(`Shift ${bulkSelectedShift} assigned to ${selectedIds.length} employees! 🎉`, 'success');
        setEmployees(prev => prev.map(item => selectedIds.includes(item.appNo) ? {
          ...item,
          shiftCode: bulkSelectedShift,
          shiftTimings: timings,
          shiftName: sName
        } : item));
        setSelectedIds([]);
        setBulkModalOpen(false);
      } else {
        showToast(res?.message || 'Bulk assignment failed', 'error');
      }
    } catch (err: any) {
      showToast('Error in bulk assignment: ' + err.message, 'error');
    } finally {
      setSavingShift(false);
    }
  };

  // Bulk remove shift
  const handleBulkRemoveShift = async () => {
    if (selectedIds.length === 0) return;
    if (!window.confirm(`Are you sure you want to remove shift assignment for ${selectedIds.length} selected employees?`)) return;
    try {
      setSavingShift(true);
      const res = await API.removeShift({ appNos: selectedIds });
      if (res && res.success) {
        showToast(`Removed shifts for ${selectedIds.length} employees`, 'info');
        setEmployees(prev => prev.map(item => selectedIds.includes(item.appNo) ? {
          ...item,
          shiftCode: '',
          shiftTimings: '',
          shiftName: ''
        } : item));
        setSelectedIds([]);
      } else {
        showToast(res?.message || 'Failed to remove shifts', 'error');
      }
    } catch (err: any) {
      showToast('Error removing shifts: ' + err.message, 'error');
    } finally {
      setSavingShift(false);
    }
  };

  // Export to Excel / CSV
  const handleExportShiftAllocations = () => {
    if (filteredEmployees.length === 0) {
      showToast('No employee records available to export', 'error');
      return;
    }

    const exportRows = filteredEmployees.map((emp, index) => {
      const shiftObj = shiftMap[(emp.shiftCode || '').toUpperCase()];
      const timings = emp.shiftTimings || (shiftObj ? shiftObj.shift_timings : '') || 'Not Assigned';
      const sName = emp.shiftName || (shiftObj ? shiftObj.shift_name : '') || '';

      return {
        'SL No': index + 1,
        'Employee Number': emp.appNo || '',
        'Employee Name': emp.name || '',
        'Shift Assigned': emp.shiftCode || 'Unassigned',
        'Shift Timings': timings,
        'Shift Details': sName,
        'Department': emp.department || '—',
        'Section': emp.section || '—',
        'Designation': emp.desig || '—',
        'Contact Number': emp.phone || '—',
        'Email Address': emp.email || '',
        'Store Status': emp.status || 'Joined Store'
      };
    });

    const worksheet = XLSX.utils.json_to_sheet(exportRows);
    worksheet['!cols'] = [
      { wch: 8 },  // SL No
      { wch: 20 }, // Employee Number
      { wch: 26 }, // Employee Name
      { wch: 16 }, // Shift Assigned
      { wch: 22 }, // Shift Timings
      { wch: 28 }, // Shift Details
      { wch: 20 }, // Department
      { wch: 20 }, // Section
      { wch: 22 }, // Designation
      { wch: 18 }, // Contact Number
      { wch: 26 }, // Email Address
      { wch: 20 }  // Store Status
    ];

    const workbook = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(workbook, worksheet, 'Shift_Allocations');
    const dateStr = new Date().toISOString().split('T')[0];
    XLSX.writeFile(workbook, `BSC_Store_Employee_Shift_Allocations_${dateStr}.xlsx`);
    showToast(`Exported shift allocations for ${exportRows.length} employees! 🎉`, 'success');
  };

  return (
    <div className="min-h-screen bg-[#EDE8DE] flex">
      <ToastContainer />
      <Sidebar session={session} isOpen={sidebarOpen} onClose={() => setSidebarOpen(false)} />

      <div className="flex-1 lg:pl-64 flex flex-col min-w-0">
        <Topbar
          title="Shift Assigner"
          breadcrumbs={[{ label: 'Talent Management' }, { label: 'Shift Assigner' }]}
          session={session}
          onMenuClick={() => setSidebarOpen(true)}
        />

        <main className="p-4 lg:p-6 space-y-6 flex-1 overflow-y-auto pb-28">
          {/* Hero Header */}
          <div className="card-glass p-5 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
            <div>
              <h2 className="text-xl font-black text-[#1E2D4E] tracking-tight flex items-center gap-2">
                <Clock className="w-5 h-5 text-[#C9952A]" />
                <span>Showroom Floor Shift Assigner</span>
              </h2>
              <p className="text-xs text-[#666666] font-medium mt-0.5">
                Allocate work duty shifts to verified <strong>Joined Store Directory</strong> employees and export completed allocation records.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={handleExportShiftAllocations}
                disabled={filteredEmployees.length === 0}
                className="btn-primary text-xs flex items-center gap-1.5 shadow-md disabled:opacity-50 cursor-pointer"
                title="Download Excel spreadsheet of all employee shift allocations"
              >
                <Download className="w-3.5 h-3.5" />
                <span>Export Allocation File</span>
              </button>
              <button
                type="button"
                onClick={() => navigate('/settings')}
                className="btn-secondary text-xs flex items-center gap-1.5 shadow-xs cursor-pointer"
                title="Configure Shifts in System Settings"
              >
                <Settings className="w-3.5 h-3.5 text-[#C9952A]" />
                <span>Manage Shifts in Settings</span>
              </button>
            </div>
          </div>

          {/* Metric KPI Cards */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <MetricCard
              title="Joined Store Personnel"
              value={stats.total}
              subtext="Store Directory Workforce"
              icon={Store}
              color="navy"
            />
            <MetricCard
              title="Shifts Allocated"
              value={stats.allocated}
              subtext="Employees Assigned Duty"
              icon={CheckCircle}
              color="emerald"
            />
            <MetricCard
              title="Pending Shift Allocation"
              value={stats.pending}
              subtext="Awaiting Shift Placement"
              icon={AlertCircle}
              color="rose"
            />
            <MetricCard
              title="Configured Shifts"
              value={stats.activeShiftsCount}
              subtext="Available Showroom Shifts"
              icon={Clock}
              color="gold"
            />
          </div>

          {/* Filters & Search Card */}
          <div className="card-glass p-4 space-y-3">
            <div className="flex items-center justify-between border-b border-[#e2dfd7] pb-2.5">
              <div className="text-xs font-black text-[#1E2D4E] uppercase tracking-wider flex items-center gap-2">
                <Filter className="w-4 h-4 text-[#C9952A]" />
                <span>Search &amp; Filter Joined Store Employees</span>
              </div>
              <div className="flex items-center gap-2">
                <span className="text-[11px] text-[#777] font-semibold">
                  Showing {filteredEmployees.length} of {employees.length} records
                </span>
                <button
                  type="button"
                  onClick={loadData}
                  className="p-1 rounded-lg hover:bg-black/5 text-[#555] transition-colors"
                  title="Reload Data"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
                </button>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
              <div>
                <label className="text-[10.5px] font-extrabold text-[#555] uppercase block mb-1">
                  Search Employee (No, Name, Phone)
                </label>
                <div className="relative">
                  <Search className="w-3.5 h-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 text-[#777]" />
                  <input
                    type="text"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="Search by ID, name, designation..."
                    className="w-full pl-8 pr-2.5 py-1.5 rounded-xl border border-[#e2dfd7] bg-[#F9F7F4] text-xs font-semibold text-[#1E2D4E] focus:outline-none focus:border-[#1E2D4E]"
                  />
                </div>
              </div>

              <div>
                <label className="text-[10.5px] font-extrabold text-[#555] uppercase block mb-1">
                  Department
                </label>
                <select
                  value={deptFilter}
                  onChange={(e) => setDeptFilter(e.target.value)}
                  className="w-full px-2.5 py-1.5 rounded-xl border border-[#e2dfd7] bg-[#F9F7F4] text-xs font-semibold text-[#1E2D4E] focus:outline-none focus:border-[#1E2D4E]"
                >
                  <option value="All">All Departments</option>
                  {departments.map(d => (
                    <option key={d} value={d}>{d}</option>
                  ))}
                </select>
              </div>

              <div>
                <label className="text-[10.5px] font-extrabold text-[#555] uppercase block mb-1">
                  Floor Section
                </label>
                <select
                  value={sectionFilter}
                  onChange={(e) => setSectionFilter(e.target.value)}
                  className="w-full px-2.5 py-1.5 rounded-xl border border-[#e2dfd7] bg-[#F9F7F4] text-xs font-semibold text-[#1E2D4E] focus:outline-none focus:border-[#1E2D4E]"
                >
                  <option value="All">All Sections</option>
                  {sections.map(s => (
                    <option key={s} value={s}>{s}</option>
                  ))}
                </select>
              </div>

              <div>
                <label className="text-[10.5px] font-extrabold text-[#555] uppercase block mb-1">
                  Shift Allocation Status
                </label>
                <select
                  value={shiftFilter}
                  onChange={(e) => setShiftFilter(e.target.value)}
                  className="w-full px-2.5 py-1.5 rounded-xl border border-[#e2dfd7] bg-[#F9F7F4] text-xs font-semibold text-[#1E2D4E] focus:outline-none focus:border-[#1E2D4E]"
                >
                  <option value="All">All Shifts</option>
                  <option value="ASSIGNED">Only Assigned</option>
                  <option value="UNASSIGNED">Pending / Unassigned</option>
                  {shifts.map(s => (
                    <option key={s.shift_code} value={s.shift_code}>
                      {s.shift_code} ({s.shift_timings})
                    </option>
                  ))}
                </select>
              </div>
            </div>
          </div>

          {/* Table Card */}
          <div className="card-glass p-5 space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-[#e2dfd7] pb-3">
              <div>
                <h3 className="font-extrabold text-[#1E2D4E] text-base tracking-tight">
                  Joined Store Directory Personnel &amp; Shift Assignment
                </h3>
                <p className="text-xs text-[#777] font-medium mt-0.5">
                  Assign shift directly using the dropdown or use checkboxes to bulk allocate to multiple staff members.
                </p>
              </div>
              {selectedIds.length > 0 && (
                <div className="text-xs font-extrabold text-[#1E2D4E] bg-[#C9952A]/20 px-3 py-1 rounded-full border border-[#C9952A] self-start sm:self-auto">
                  {selectedIds.length} Selected for Bulk Action
                </div>
              )}
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs border-collapse">
                <thead>
                  <tr className="border-b border-[#e2dfd7] text-[10.5px] font-black uppercase text-[#777777] tracking-wider bg-[#F9F7F4]/60">
                    <th className="py-3.5 px-3 text-center w-12">SL.NO</th>
                    <th className="py-3.5 px-3 text-center w-10">
                      <button
                        type="button"
                        onClick={handleToggleSelectAll}
                        className="focus:outline-none text-[#555] hover:text-[#1E2D4E] cursor-pointer"
                        title={selectedIds.length === filteredEmployees.length && filteredEmployees.length > 0 ? 'Deselect All' : 'Select All'}
                      >
                        {selectedIds.length === filteredEmployees.length && filteredEmployees.length > 0 ? (
                          <CheckSquare className="w-4 h-4 text-[#1E2D4E]" />
                        ) : (
                          <Square className="w-4 h-4 text-[#888]" />
                        )}
                      </button>
                    </th>
                    <th className="py-3.5 px-4 font-extrabold">Employee Number</th>
                    <th className="py-3.5 px-4 font-extrabold">Employee Name</th>
                    <th className="py-3.5 px-4 font-extrabold">Department</th>
                    <th className="py-3.5 px-4 font-extrabold">Section</th>
                    <th className="py-3.5 px-4 font-extrabold">Designation</th>
                    <th className="py-3.5 px-4 min-w-[240px] font-extrabold">Assigned Shift</th>
                    <th className="py-3.5 px-4 font-extrabold">Shift Timings</th>
                    <th className="py-3.5 px-4 text-center font-extrabold">Store Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#e2dfd7]/60">
                  {filteredEmployees.length > 0 ? (
                    filteredEmployees.map((emp, idx) => {
                      const isSelected = selectedIds.includes(emp.appNo);
                      const currentShift = shiftMap[(emp.shiftCode || '').toUpperCase()];
                      const timings = emp.shiftTimings || (currentShift ? currentShift.shift_timings : '');

                      return (
                        <tr
                          key={emp.appNo || idx}
                          className={`hover:bg-black/5 transition-colors font-medium ${isSelected ? 'bg-[#C9952A]/10' : ''}`}
                        >
                          <td className="py-3.5 px-3 text-center font-bold text-[#666]">
                            {idx + 1}
                          </td>

                          <td className="py-3.5 px-3 text-center">
                            <button
                              type="button"
                              onClick={() => handleToggleSelectOne(emp.appNo)}
                              className="focus:outline-none cursor-pointer"
                            >
                              {isSelected ? (
                                <CheckSquare className="w-4 h-4 text-[#1E2D4E]" />
                              ) : (
                                <Square className="w-4 h-4 text-[#888]" />
                              )}
                            </button>
                          </td>

                          <td className="py-3.5 px-4 font-mono font-black text-[#1E2D4E]">
                            <span className="px-2 py-0.5 rounded-lg bg-white border border-[#e2dfd7] shadow-2xs">
                              {emp.appNo}
                            </span>
                          </td>

                          <td className="py-3.5 px-4">
                            <div className="flex items-center gap-2.5">
                              {emp.photoUrl ? (
                                <img
                                  src={emp.photoUrl}
                                  alt={emp.name}
                                  className="w-8 h-8 rounded-full object-cover border border-[#C9952A] shadow-xs"
                                  onError={(e) => { (e.target as any).style.display = 'none'; }}
                                />
                              ) : (
                                <div className="w-8 h-8 rounded-full bg-[#1E2D4E] text-[#C9952A] font-black text-xs flex items-center justify-center shadow-xs">
                                  {(emp.name || 'EM').slice(0, 2).toUpperCase()}
                                </div>
                              )}
                              <div>
                                <span className="font-extrabold text-[#1E2D4E] block">
                                  {emp.name}
                                </span>
                                <span className="text-[10px] text-[#777] font-medium font-mono">
                                  {emp.phone || '—'}
                                </span>
                              </div>
                            </div>
                          </td>

                          <td className="py-3.5 px-4 font-bold text-[#1E2D4E]">
                            {emp.department || '—'}
                          </td>

                          <td className="py-3.5 px-4 font-semibold text-[#555]">
                            {emp.section ? (
                              <span className="inline-block px-2 py-0.5 rounded bg-emerald-50 text-emerald-900 border border-emerald-200/60 font-semibold text-[11px]">
                                {emp.section}
                              </span>
                            ) : (
                              <span className="text-[#999] italic">Unassigned</span>
                            )}
                          </td>

                          <td className="py-3.5 px-4 font-bold text-[#444]">
                            {emp.desig || '—'}
                          </td>

                          <td className="py-3.5 px-4">
                            <div className="flex items-center gap-2">
                              <select
                                value={emp.shiftCode || ''}
                                onChange={(e) => handleSingleAssign(emp, e.target.value)}
                                className="w-full px-2.5 py-1.5 rounded-xl border border-[#e2dfd7] bg-white text-xs font-bold text-[#1E2D4E] focus:border-[#1E2D4E] shadow-2xs"
                              >
                                <option value="">-- No Shift Assigned --</option>
                                {shifts.map(s => (
                                  <option key={s.shift_code} value={s.shift_code}>
                                    {s.shift_code} — {s.shift_timings} ({s.shift_name || s.shift_code})
                                  </option>
                                ))}
                              </select>
                              {emp.shiftCode && (
                                <span className="w-2.5 h-2.5 rounded-full bg-emerald-500 shrink-0" title="Shift assigned" />
                              )}
                            </div>
                          </td>

                          <td className="py-3.5 px-4">
                            {timings ? (
                              <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-xl bg-amber-50 text-amber-950 border border-amber-200/70 font-mono font-bold text-[11px] whitespace-nowrap">
                                <Clock className="w-3 h-3 text-[#C9952A]" />
                                {timings}
                              </span>
                            ) : (
                              <span className="text-[#888] font-mono text-[11px]">—</span>
                            )}
                          </td>

                          <td className="py-3.5 px-4 text-center">
                            <span className="px-2.5 py-1 rounded-full text-[10px] font-black uppercase tracking-wider bg-emerald-100 text-emerald-800 border border-emerald-300">
                              Joined Store
                            </span>
                          </td>
                        </tr>
                      );
                    })
                  ) : (
                    <tr>
                      <td colSpan={10} className="py-12 text-center text-xs text-[#777] font-semibold">
                        {loading ? 'Loading joined store directory employees...' : 'No joined store employees found matching filters.'}
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </main>
      </div>

      {/* ── Floating Bulk Action Toolbar ── */}
      {selectedIds.length > 0 && (
        <div className="fixed bottom-6 left-1/2 -translate-x-1/2 z-40 bg-[#1E2D4E] text-white px-6 py-3.5 rounded-2xl shadow-2xl border border-amber-400/30 flex items-center gap-4 animate-bounce-subtle">
          <span className="text-xs font-bold">
            <span className="text-[#C9952A] font-black">{selectedIds.length}</span> Employees Selected
          </span>
          <div className="h-4 w-px bg-white/20" />
          <button
            type="button"
            onClick={() => {
              setBulkSelectedShift(shifts[0]?.shift_code || '');
              setBulkModalOpen(true);
            }}
            className="px-3.5 py-1.5 rounded-xl bg-[#C9952A] text-slate-950 font-black text-xs hover:bg-amber-500 transition-all shadow-xs flex items-center gap-1.5 cursor-pointer"
          >
            <Clock className="w-3.5 h-3.5" />
            <span>Bulk Assign Shift</span>
          </button>
          <button
            type="button"
            onClick={handleBulkRemoveShift}
            disabled={savingShift}
            className="px-3.5 py-1.5 rounded-xl bg-rose-600/30 text-rose-200 border border-rose-400/40 font-bold text-xs hover:bg-rose-600 hover:text-white transition-all shadow-xs cursor-pointer"
          >
            <span>Remove Shift</span>
          </button>
          <button
            type="button"
            onClick={() => setSelectedIds([])}
            className="p-1 rounded-lg text-white/60 hover:text-white cursor-pointer"
            title="Clear Selection"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* ── Bulk Assign Shift Modal ── */}
      {bulkModalOpen && (
        <div
          className="fixed inset-0 z-50 bg-[#1E2D4E]/60 backdrop-blur-xs flex items-center justify-center p-4 animate-fade-in"
          onClick={(e) => { if (e.target === e.currentTarget) setBulkModalOpen(false); }}
        >
          <div className="bg-[#EDE8DE] rounded-2xl border border-[#e2dfd7] shadow-2xl w-full max-w-md p-6 space-y-5 animate-scale-in">
            <div className="flex items-center justify-between border-b border-[#e2dfd7] pb-3">
              <div>
                <h3 className="font-extrabold text-[#1E2D4E] text-base">Bulk Shift Allocation</h3>
                <p className="text-xs text-[#777] font-medium">
                  Assign shift for {selectedIds.length} selected store personnel
                </p>
              </div>
              <button
                type="button"
                onClick={() => setBulkModalOpen(false)}
                className="w-8 h-8 rounded-full bg-[#1E2D4E]/10 hover:bg-[#1E2D4E] hover:text-white text-[#1E2D4E] flex items-center justify-center transition-colors cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-3 text-xs font-semibold text-[#1E2D4E]">
              <div>
                <label className="block text-[11px] font-black uppercase mb-1">
                  Select Shift Option *
                </label>
                <select
                  value={bulkSelectedShift}
                  onChange={(e) => setBulkSelectedShift(e.target.value)}
                  className="w-full px-3 py-2.5 rounded-xl border border-[#e2dfd7] bg-white font-bold text-xs shadow-xs"
                >
                  <option value="">-- Choose Shift to Assign --</option>
                  {shifts.map(s => (
                    <option key={s.shift_code} value={s.shift_code}>
                      {s.shift_code} — {s.shift_timings} ({s.shift_name || s.shift_code})
                    </option>
                  ))}
                </select>
              </div>

              {bulkSelectedShift && shiftMap[bulkSelectedShift.toUpperCase()] && (
                <div className="p-3.5 rounded-xl bg-amber-50 border border-amber-200 text-amber-950 space-y-1">
                  <div className="flex items-center gap-1.5 font-bold text-xs">
                    <Clock className="w-3.5 h-3.5 text-[#C9952A]" />
                    <span>Shift Details: {bulkSelectedShift}</span>
                  </div>
                  <div className="text-[11px] font-medium text-[#666]">
                    Timings: <strong className="font-mono text-[#1E2D4E]">{shiftMap[bulkSelectedShift.toUpperCase()].shift_timings}</strong>
                  </div>
                  {shiftMap[bulkSelectedShift.toUpperCase()].description && (
                    <div className="text-[10.5px] text-[#777] italic">
                      {shiftMap[bulkSelectedShift.toUpperCase()].description}
                    </div>
                  )}
                </div>
              )}
            </div>

            <div className="flex items-center justify-end gap-2 pt-3 border-t border-[#e2dfd7]">
              <button
                type="button"
                onClick={() => setBulkModalOpen(false)}
                className="px-4 py-2 rounded-xl border border-[#e2dfd7] bg-white text-[#1E2D4E] font-bold text-xs hover:bg-[#F9F7F4] cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleExecuteBulkAssign}
                disabled={savingShift || !bulkSelectedShift}
                className="btn-primary text-xs flex items-center gap-1.5 shadow-sm disabled:opacity-50 cursor-pointer"
              >
                {savingShift ? <RefreshCw className="w-3.5 h-3.5 animate-spin" /> : <Check className="w-3.5 h-3.5" />}
                <span>Confirm Bulk Shift Allocation</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
