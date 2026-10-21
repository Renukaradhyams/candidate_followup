/**
 * BSC Enterprise HRMS API Client Service
 */

const getApiBase = () => {
  // @ts-ignore - suppress vite env errors in standard TS compiler
  if (typeof import.meta !== 'undefined' && import.meta.env && import.meta.env.VITE_API_URL) return import.meta.env.VITE_API_URL;
  return '/api';
};

export interface UserSession {
  username: string;
  role: 'HR' | 'Manager' | 'Admin' | 'Super Admin' | string;
  fullName: string;
  displayName: string;
  token?: string;
}

export const Auth = {
  save(session: UserSession) {
    try {
      sessionStorage.setItem('bsc_crm_session', JSON.stringify({
        ...session,
        loginAt: Date.now()
      }));
      // Remove from localStorage so closing and reopening tab always requires re-login
      localStorage.removeItem('bsc_crm_session');
    } catch (e) {}
  },

  get(): (UserSession & { loginAt: number }) | null {
    try {
      const data = sessionStorage.getItem('bsc_crm_session');
      return data ? JSON.parse(data) : null;
    } catch {
      return null;
    }
  },

  check(): boolean {
    const session = this.get();
    if (!session || !session.token) {
      this.clear();
      return false;
    }
    // Strict 1-hour session expiration (60 minutes)
    const ONE_HOUR_MS = 60 * 60 * 1000;
    if (Date.now() - session.loginAt > ONE_HOUR_MS) {
      this.clear();
      return false;
    }
    return true;
  },

  clear() {
    try {
      sessionStorage.removeItem('bsc_crm_session');
      localStorage.removeItem('bsc_crm_session');
    } catch (e) {}
  },

  logout() {
    this.clear();
    if (typeof window !== 'undefined') {
      window.location.replace('/login');
    }
  }
};

export const apiFetch = async (endpoint: string, options: RequestInit = {}) => {
  const session = Auth.get();
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...(options.headers as Record<string, string>)
  };

  const isPublicRoute = endpoint.includes('/public/') || endpoint.includes('/auth/login') || endpoint.includes('/candidate-entry');

  if (session && session.token && !isPublicRoute) {
    headers['Authorization'] = `Bearer ${session.token}`;
    headers['x-auth-token'] = session.token; // Fallback for Hostinger Apache stripping Authorization header
  }

  const apiBase = getApiBase();
  const url = endpoint.startsWith('http') ? endpoint : `${apiBase}${endpoint}`;

  // 30-second client-side request timeout controller
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 30000);
  const signal = options.signal || controller.signal;

  try {
    const res = await fetch(url, {
      ...options,
      headers,
      signal
    });
    clearTimeout(timeoutId);

    if (!res.ok) {
      const errorData = await res.json().catch(() => ({}));
      let errorMsg = errorData.message || `HTTP ${res.status}`;

      if (res.status === 408) {
        errorMsg = 'Server request timed out (408 Request Timeout). The operation took too long to respond. Please try again.';
        console.error(`[408 TIMEOUT ERROR] Request timed out for URL: ${url}`);
      } else if (res.status === 403) {
        console.error(`[403 FORBIDDEN ERROR] Access denied for URL: ${url}`, {
          url,
          status: res.status,
          user: session ? { username: session.username, role: session.role } : 'Guest',
          timestamp: new Date().toISOString(),
          errorData
        });
      } else if (res.status === 401 && !endpoint.includes('/auth/login')) {
        console.warn(`[401 UNAUTHORIZED] Token expired or invalid for URL: ${url}`);
        Auth.clear();
      }
      throw new Error(errorMsg);
    }
    return await res.json();
  } catch (err: any) {
    clearTimeout(timeoutId);
    if (err.name === 'AbortError') {
      const timeoutMsg = 'Request timed out after 30 seconds. Please check your connection and try again.';
      console.warn(`[API Fetch Timeout: ${endpoint}]`, timeoutMsg);
      throw new Error(timeoutMsg);
    }
    console.warn(`[API Fetch Error: ${endpoint}]`, err.message);
    throw err;
  }
};

// Legacy Apps Script API Action Dispatcher Wrapper for 100% compatibility
export const API = {
  async call(action: string, params: any = {}) {
    try {
      const res = await apiFetch('/legacy', {
        method: 'POST',
        body: JSON.stringify({ action, ...params })
      });
      return res;
    } catch (err: any) {
      console.warn(`[Legacy Dispatch Error: ${action}]`, err.message);
      return { success: false, error: err.message };
    }
  },

  // Auth
  async verifyUser(username: string, password: string) {
    return apiFetch('/auth/login', {
      method: 'POST',
      body: JSON.stringify({ username, password })
    });
  },

  // Candidates
  async uploadDocuments(formData: FormData, candName?: string, appNo?: string) {
    const session = Auth.get();
    const headers: Record<string, string> = {};
    if (session && session.token) {
      headers['Authorization'] = `Bearer ${session.token}`;
      headers['x-auth-token'] = session.token;
    }
    if (candName) {
      headers['x-candidate-name'] = encodeURIComponent(candName);
    }
    if (appNo) {
      headers['x-app-no'] = appNo;
    }
    const apiBase = getApiBase();
    const url = `${apiBase}/candidates/upload-documents`;
    const res = await fetch(url, { method: 'POST', headers, body: formData });
    if (!res.ok) {
      if (res.status === 401 || res.status === 403) {
        console.warn(`[Upload Documents Security Warning] Server returned HTTP ${res.status}`);
      }
      throw new Error(`Upload failed with HTTP status ${res.status}`);
    }
    return await res.json();
  },
  async getCandidates(filters: any = {}) {
    const query = new URLSearchParams(filters).toString();
    return apiFetch(`/candidates?${query}`);
  },
  async getEmployees(params?: { storeOnly?: boolean }) {
    const q = params?.storeOnly ? '?storeOnly=true' : '';
    return apiFetch(`/employees${q}`);
  },
  async addCandidate(data: any) {
    // Legacy route uses /add or we just map it in our generic call
    return apiFetch('/candidates', {
      method: 'POST',
      body: JSON.stringify({ data })
    });
  },
  async deleteCandidate(appNo: string, userContext?: any) {
    const session = Auth.get();
    const headers: Record<string, string> = {};
    if (session) {
      if ((session as any).phone) headers['x-user-phone'] = (session as any).phone;
      if (session.username || session.fullName) headers['x-user-name'] = session.username || session.fullName;
      if (session.role) headers['x-user-role'] = session.role;
    }
    if (userContext?.phone) headers['x-user-phone'] = userContext.phone;

    return apiFetch(`/candidates/${appNo}`, {
      method: 'DELETE',
      headers,
      body: userContext ? JSON.stringify(userContext) : undefined
    });
  },
  async getDeletionLogs(limit: number = 200) {
    return apiFetch(`/candidates/deletion-logs?limit=${limit}`);
  },
  async updateCandidate(appNo: string, updates: any, candName?: string, doneBy?: string) {
    return apiFetch(`/candidates/${appNo}`, {
      method: 'PUT',
      body: JSON.stringify({ appNo, updates, candName, doneBy })
    });
  },
  async checkDuplicate(phone: string) {
    return apiFetch(`/candidates/check-duplicate?phone=${encodeURIComponent(phone)}`);
  },
  async getNextAppNo() {
    return apiFetch('/candidates/next-app-no');
  },
  async getKPIs(dateRange?: string, fromDate?: string, toDate?: string) {
    const params = new URLSearchParams();
    if (dateRange) params.append('range', dateRange);
    if (fromDate) params.append('fromDate', fromDate);
    if (toDate) params.append('toDate', toDate);
    const qs = params.toString();
    return apiFetch(`/candidates/kpis${qs ? `?${qs}` : ''}`);
  },
  async getPendingActions() {
    return apiFetch('/candidates/pending-actions');
  },
  async getSourceBreakdown() {
    return apiFetch('/candidates/source-breakdown');
  },
  async getActivityFull(appNo: string) {
    return apiFetch(`/candidates/activity-full?appNo=${encodeURIComponent(appNo)}`);
  },
  async getActivity(params: { limit?: number } = {}) {
    return apiFetch(`/candidates/activity?limit=${params.limit || 10}`);
  },

  // Interviews
  async getInterviews() {
    return apiFetch('/interviews');
  },
  async getInterviewQuestions(desig?: string, round?: string) {
    const query = new URLSearchParams({ desig: desig || '', round: round || 'HR' }).toString();
    return apiFetch(`/interviews/questions?${query}`);
  },
  async saveCallStep(p: any) {
    return apiFetch('/interviews/save-call-step', {
      method: 'POST',
      body: JSON.stringify(p)
    });
  },
  async getCallStatus(appNo: string) {
    return apiFetch(`/interviews/call-status?appNo=${encodeURIComponent(appNo)}`);
  },
  async saveScore(appNo: string, round: string, scores: any, offeredSalary?: string, offeredDoj?: string) {
    return apiFetch('/interviews/save-score', {
      method: 'POST',
      body: JSON.stringify({ appNo, round, scores, offeredSalary, offeredDoj })
    });
  },
  async generateInterviewToken(p: any) {
    return apiFetch('/interviews/generate-token', {
      method: 'POST',
      body: JSON.stringify(p)
    });
  },
  async approveSelection(p: any) {
    return apiFetch('/interviews/approve-selection', {
      method: 'POST',
      body: JSON.stringify(p)
    });
  },
  async rejectCandidate(p: any) {
    return apiFetch('/interviews/reject-candidate', {
      method: 'POST',
      body: JSON.stringify(p)
    });
  },
  async getSelectedCandidates() {
    return apiFetch('/interviews/selected');
  },
  async getRejectedCandidates() {
    return apiFetch('/interviews/rejected');
  },

  // Offers
  async getOffers() {
    return apiFetch('/offers');
  },
  async createDirectOffer(p: any) {
    return apiFetch('/offers/direct', {
      method: 'POST',
      body: JSON.stringify(p)
    });
  },
  async logOfferCall(p: any) {
    return apiFetch('/offers/log-call', {
      method: 'POST',
      body: JSON.stringify(p)
    });
  },
  async updateOfferStatus(p: any) {
    return apiFetch('/offers/update-status', {
      method: 'POST',
      body: JSON.stringify(p)
    });
  },
  async updateOfferDetails(p: any) {
    return apiFetch('/offers/update-details', {
      method: 'POST',
      body: JSON.stringify(p)
    });
  },
  async acceptOffer(p: any) {
    return apiFetch('/offers/accept', {
      method: 'POST',
      body: JSON.stringify(p)
    });
  },
  async rejectOffer(p: any) {
    return apiFetch('/offers/reject', {
      method: 'POST',
      body: JSON.stringify(p)
    });
  },
  async markJoined(p: any) {
    return apiFetch('/offers/mark-joined', {
      method: 'POST',
      body: JSON.stringify(p)
    });
  },

  // Onboarding & Exit
  async getOnboardingList() { return apiFetch('/onboarding/list'); },
  async createOnboarding(p: any) { return apiFetch('/onboarding/create', { method: 'POST', body: JSON.stringify(p) }); },
  async getOnboardingItems(recordId: string) { return apiFetch(`/onboarding/items?recordId=${encodeURIComponent(recordId)}`); },
  async updateOnboardingItem(p: any) { return apiFetch('/onboarding/update-item', { method: 'POST', body: JSON.stringify(p) }); },
  async completeOnboarding(p: any) { return apiFetch('/onboarding/complete', { method: 'POST', body: JSON.stringify(p) }); },

  async getExitList() { return apiFetch('/exit/list'); },
  async createExit(p: any) { return apiFetch('/exit/create', { method: 'POST', body: JSON.stringify(p) }); },
  async getExitItems(recordId: string) { return apiFetch(`/exit/items?recordId=${encodeURIComponent(recordId)}`); },
  async updateExitItem(p: any) { return apiFetch('/exit/update-item', { method: 'POST', body: JSON.stringify(p) }); },
  async completeExit(p: any) { return apiFetch('/exit/complete', { method: 'POST', body: JSON.stringify(p) }); },

  // Settings
  async getUsers() { return apiFetch('/settings/users'); },
  async addUser(p: any) { return apiFetch('/settings/users/add', { method: 'POST', body: JSON.stringify(p) }); },
  async updateUser(p: any) { return apiFetch('/settings/users/update', { method: 'POST', body: JSON.stringify(p) }); },
  async getPageSettings() { 
    try {
      return await apiFetch('/settings/page-visibility'); 
    } catch (e) {
      return {};
    }
  },
  async savePageSettings(settings: any) { return apiFetch('/settings/page-visibility', { method: 'POST', body: JSON.stringify({ settings }) }); },
  async getDesignations() { return apiFetch('/settings/designations'); },
  async getPublicDesignations() { return API.call('getPublicDesignations'); },
  async addDesignation(name: string) { return apiFetch('/settings/designations/add', { method: 'POST', body: JSON.stringify({ name }) }); },
  async deleteDesignation(name: string) { return apiFetch('/settings/designations/delete', { method: 'POST', body: JSON.stringify({ name }) }); },
  async changeEmployeeNumber(payload: { oldAppNo: string; newAppNo: string; reason?: string }) {
    return apiFetch('/settings/change-employee-number', { method: 'POST', body: JSON.stringify(payload) });
  },
  async bulkChangeEmployeeNumber(changes: Array<{ oldAppNo: string; newAppNo: string; reason?: string }>) {
    return apiFetch('/settings/bulk-change-employee-number', { method: 'POST', body: JSON.stringify({ changes }) });
  },

  // Broadcasts
  async getBroadcasts() { return apiFetch('/broadcasts'); },
  async createBroadcast(payload: any) { return apiFetch('/broadcasts', { method: 'POST', body: JSON.stringify(payload) }); },
  async deleteBroadcast(id: string | number) { return apiFetch(`/broadcasts/${id}`, { method: 'DELETE' }); },

  // Department Hiring & Section Allocation
  async getHiringTargets() { return apiFetch('/dept-hiring/targets'); },
  async saveHiringTarget(payload: any) { return apiFetch('/dept-hiring/targets', { method: 'POST', body: JSON.stringify(payload) }); },
  async getSectionAllocations() { return apiFetch('/section-allocations'); },
  async saveSectionAllocation(payload: any) { return apiFetch('/section-allocations', { method: 'POST', body: JSON.stringify(payload) }); },
  async bulkSaveSectionAllocation(payload: any) { return apiFetch('/section-allocations/bulk', { method: 'POST', body: JSON.stringify(payload) }); },

  // Shifts Master & Shift Assigner
  async getShifts() { return apiFetch('/shifts'); },
  async addShift(payload: { shiftCode: string; shiftName: string; shiftTimings: string; description?: string }) {
    return apiFetch('/shifts', { method: 'POST', body: JSON.stringify(payload) });
  },
  async updateShift(id: number | string, payload: any) {
    return apiFetch(`/shifts/${id}`, { method: 'PUT', body: JSON.stringify(payload) });
  },
  async deleteShift(id: number | string) {
    return apiFetch(`/shifts/${id}`, { method: 'DELETE' });
  },
  async getShiftAssignerEmployees() { return apiFetch('/shift-assigner/employees'); },
  async assignShift(payload: { appNo: string; employeeName?: string; shiftCode: string; shiftTimings?: string; department?: string; section?: string; assignedBy?: string }) {
    return apiFetch('/shift-assigner/assign', { method: 'POST', body: JSON.stringify(payload) });
  },
  async bulkAssignShift(payload: { employees: Array<{ appNo: string; name?: string; department?: string; section?: string }>; shiftCode: string; shiftTimings?: string; assignedBy?: string }) {
    return apiFetch('/shift-assigner/bulk-assign', { method: 'POST', body: JSON.stringify(payload) });
  },
  async removeShift(payload: { appNos?: string[]; appNo?: string }) {
    return apiFetch('/shift-assigner/remove', { method: 'POST', body: JSON.stringify(payload) });
  },

  // Department Sections CRUD
  async getDepartmentSections() { return apiFetch('/dept-hiring/sections'); },
  async addDepartmentSection(payload: any) { return apiFetch('/dept-hiring/sections/add', { method: 'POST', body: JSON.stringify(payload) }); },
  async editDepartmentSection(payload: any) { return apiFetch('/dept-hiring/sections/edit', { method: 'POST', body: JSON.stringify(payload) }); },
  async deleteDepartmentSection(payload: number | string | { id?: number | string; department?: string; sectionName?: string }) { 
    const bodyObj = typeof payload === 'object' ? payload : { id: payload };
    return apiFetch('/dept-hiring/sections/delete', { method: 'POST', body: JSON.stringify(bodyObj) }); 
  },

  // Joining Confirmation Call Desk
  async getJoiningCallDesk(filters: any = {}) {
    const query = new URLSearchParams(filters).toString();
    return apiFetch(`/joining-call-desk${query ? '?' + query : ''}`);
  },
  async updateCallDeskStatus(payload: { appNo: string; callStatus?: string; dojConfirmation?: string; notes?: string; followUpDate?: string; doneBy?: string }) {
    return apiFetch('/joining-call-desk/update-status', { method: 'POST', body: JSON.stringify(payload) });
  },
  async getCallDeskHistory(appNo: string) {
    return apiFetch(`/joining-call-desk/history/${encodeURIComponent(appNo)}`);
  },
  async updateCallDeskDOJ(payload: { appNo: string; newDoj?: string; offeredDoj?: string; doneBy?: string }) {
    return apiFetch('/joining-call-desk/update-doj', { method: 'POST', body: JSON.stringify(payload) });
  },
  // V2 endpoints
  async getCallDeskSummary() { return apiFetch('/joining-call-desk/summary'); },
  async getCallDeskByDesignation(designation: string) {
    return apiFetch(`/joining-call-desk/by-designation/${encodeURIComponent(designation)}`);
  },
  async getCallDeskAnalytics() { return apiFetch('/joining-call-desk/analytics'); },

  // Not Joined Desk (Non-Joiners Tracking)
  async getNotJoinedSummary() { return apiFetch('/not-joined-desk/summary'); },
  async getNotJoinedByDesignation(designation: string) {
    return apiFetch(`/not-joined-desk/by-designation/${encodeURIComponent(designation)}`);
  },
  async getNotJoinedAnalytics() { return apiFetch('/not-joined-desk/analytics'); },
  async getNotJoinedAll() { return apiFetch('/not-joined-desk/all'); },

  // Workforce Analytics
  async getWorkforceAnalytics(filters: any = {}) {
    const query = new URLSearchParams(filters).toString();
    return apiFetch(`/workforce-analytics${query ? '?' + query : ''}`);
  },

  // DOJ Planning
  async getDojPlanning(filters: any = {}) {
    const query = new URLSearchParams(filters).toString();
    return apiFetch(`/doj-planning${query ? '?' + query : ''}`);
  },

  // BSC Batch Plan Service
  async getBatchPlanData() { return apiFetch('/batch-plan/data'); },
  async createBatch(payload: any) { return apiFetch('/batch-plan/batches', { method: 'POST', body: JSON.stringify(payload) }); },
  async updateBatch(id: number | string, payload: any) { return apiFetch(`/batch-plan/batches/${id}`, { method: 'PUT', body: JSON.stringify(payload) }); },
  async deleteBatch(id: number | string) { return apiFetch(`/batch-plan/batches/${id}`, { method: 'DELETE' }); },
  async assignBatchLeader(payload: any) { return apiFetch('/batch-plan/assign-batch-leader', { method: 'POST', body: JSON.stringify(payload) }); },
  async createGroup(payload: any) { return apiFetch('/batch-plan/groups', { method: 'POST', body: JSON.stringify(payload) }); },
  async updateGroup(id: number | string, payload: any) { return apiFetch(`/batch-plan/groups/${id}`, { method: 'PUT', body: JSON.stringify(payload) }); },
  async deleteGroup(id: number | string) { return apiFetch(`/batch-plan/groups/${id}`, { method: 'DELETE' }); },
  async assignGroupLeader(payload: any) { return apiFetch('/batch-plan/assign-group-leader', { method: 'POST', body: JSON.stringify(payload) }); },
  async addMemberToGroup(payload: any) { return apiFetch('/batch-plan/add-member', { method: 'POST', body: JSON.stringify(payload) }); },
  async bulkAddMembers(payload: any) { return apiFetch('/batch-plan/bulk-add-members', { method: 'POST', body: JSON.stringify(payload) }); },
  async moveMemberGroup(payload: any) { return apiFetch('/batch-plan/move-member', { method: 'POST', body: JSON.stringify(payload) }); },
  async removeMemberFromGroup(payload: any) { return apiFetch('/batch-plan/remove-member', { method: 'POST', body: JSON.stringify(payload) }); },
  async getBatchAttendance(batchId: number | string, dayNumber: number) { return apiFetch(`/batch-plan/attendance?batchId=${batchId}&dayNumber=${dayNumber}`); },
  async saveBatchAttendance(payload: any) { return apiFetch('/batch-plan/attendance', { method: 'POST', body: JSON.stringify(payload) }); },
  async getBatchAttendanceSummary(batchId: number | string) { return apiFetch(`/batch-plan/attendance/summary?batchId=${batchId}`); },

  // File URL Helper
  fileUrl(url: string | null | undefined): string | null {
    if (!url) return null;
    let clean = url.trim();
    if (!clean) return null;
    if (clean.startsWith('http://') || clean.startsWith('https://')) return clean;
    if (clean.startsWith('uploads/')) clean = `/${clean}`;
    const filename = clean.split('/').pop() || clean;
    if (filename.startsWith('photo') && !clean.includes('applicants')) return `/uploads/candidate-photos/${filename}`;
    if (filename.startsWith('resume') && !clean.includes('applicants')) return `/uploads/candidate-resumes/${filename}`;
    if ((filename.startsWith('aadhar') || filename.startsWith('aadhaar') || filename.startsWith('pan') || filename.startsWith('document')) && !clean.includes('applicants')) return `/uploads/employee-documents/${filename}`;
    if (clean.startsWith('/uploads/')) return clean;
    return `/uploads/misc/${filename}`;
  }
};
