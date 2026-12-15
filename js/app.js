import { initializeApp } from "https://www.gstatic.com/firebasejs/10.14.1/firebase-app.js";
import { getFirestore, collection, getDocs, addDoc, updateDoc, deleteDoc, deleteField, doc, getDoc, query, where, serverTimestamp } from "https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore.js";
import { getAuth, onAuthStateChanged, signInWithEmailAndPassword, createUserWithEmailAndPassword, signOut } from "https://www.gstatic.com/firebasejs/10.14.1/firebase-auth.js";
import { writeBatch } from "https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore.js";
import { firebaseConfig } from "./firebase-config.js";

const $ = id => document.getElementById(id);
const DAYS = ["Monday","Tuesday","Wednesday","Thursday","Friday","Saturday","Sunday"];
const SHIFT_COLORS = ["shift-blue","shift-orange","shift-yellow","shift-green","shift-purple","shift-red"];
let db, auth, currentUser=null, userProfile=null, isBootstrapping=false, employees=[], allEmployees=[], departments=[], departmentsUnavailable=false, viewDepartment="", schedules=[], shiftTemplates=[], periodStart=new Date(), periodEnd=new Date(), toastTimer;
const canManage = () => ["admin","scheduler"].includes(userProfile?.role);
const isAdmin = () => userProfile?.role === "admin";
const dateKey=d=>`${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,"0")}-${String(d.getDate()).padStart(2,"0")}`;
const safeText=v=>String(v??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
// Rows follow the saved "order" field; employees without one go last, alphabetically.
const compareEmployees=(x,y)=>{const a=Number.isFinite(x.order)?x.order:Infinity,b=Number.isFinite(y.order)?y.order:Infinity;return a!==b?(a<b?-1:1):(x.name||"").localeCompare(y.name||"")};
const employeeName=id=>allEmployees.find(e=>e.id===id)?.name||employees.find(e=>e.id===id)?.name||"Unknown employee";
function showToast(message){const el=$("toast");el.textContent=message;el.classList.add("show");clearTimeout(toastTimer);toastTimer=setTimeout(()=>el.classList.remove("show"),2600)}
function formatTime(t){if(!t)return"";const[h,m]=t.split(":").map(Number);return new Date(2000,0,1,h,m).toLocaleTimeString("en-US",{hour:"numeric",minute:"2-digit"}).replace(":00","").replace(" AM","am").replace(" PM","pm").toUpperCase()}
function shortTime(t){if(!t)return"";const[h,m]=t.split(":").map(Number);return `${h%12||12}${m?":"+String(m).padStart(2,"0"):""}`}
function dateRange(){const out=[];const d=new Date(periodStart);d.setHours(0,0,0,0);while(d<=periodEnd&&out.length<31){out.push(new Date(d));d.setDate(d.getDate()+1)}return out}
function presetDefaults(){return[{label:"6 AM - 2 PM",start:"06:00",end:"14:00"},{label:"8 AM - 4 PM",start:"08:00",end:"16:00"},{label:"9 AM - 5 PM",start:"09:00",end:"17:00"},{label:"2 PM - 10 PM",start:"14:00",end:"22:00"}]}
// The four standard shifts keep fixed colours; every other time range gets its own colour
// from a separate palette (purple stays reserved for custom assignments).
const EXTRA_SHIFT_COLORS=["shift-teal","shift-pink","shift-lime","shift-sky","shift-sand","shift-red","shift-mint","shift-peach"];
function colorClass(shift){
 const key=`${shift.start}|${shift.end}`;
 const standard={"09:00|17:00":"shift-blue","14:00|22:00":"shift-orange","06:00|14:00":"shift-yellow","08:00|16:00":"shift-green"};
 if(standard[key])return standard[key];
 const extras=[...new Set(shiftTemplates.map(p=>`${p.start}|${p.end}`).filter(k=>!standard[k]))].sort();
 const idx=extras.indexOf(key);
 return idx<0?"shift-red":EXTRA_SHIFT_COLORS[idx%EXTRA_SHIFT_COLORS.length];
}
function shiftCode(shift){return `${shortTime(shift.start)}-${shortTime(shift.end)}`}
function findScheduleFor(empId,key){return [...schedules].reverse().find(s=>s.employeeId===empId&&key>=s.startDate&&key<=s.endDate)||null}
function getShiftFor(empId,date){const key=dateKey(date),dayName=DAYS[(date.getDay()+6)%7];const found=schedules.filter(s=>s.employeeId===empId&&key>=s.startDate&&key<=s.endDate);for(let i=found.length-1;i>=0;i--){const s=found[i];if(s.dateAssignments&&Object.prototype.hasOwnProperty.call(s.dateAssignments,key))return s.dateAssignments[key]?.type==='off'?null:s.dateAssignments[key];if(s.days?.[dayName]?.enabled)return s.days[dayName]}return null}
function renderSheet(){
 const dates=dateRange();
 const startLabel=periodStart.toLocaleDateString("en-US",{month:"short",day:"numeric"}).toUpperCase();
 const endLabel=periodEnd.toLocaleDateString("en-US",{month:"short",day:"numeric",year:"numeric"}).toUpperCase();
 $("periodTitle").textContent=`${startLabel} – ${endLabel}`;
 const titleDept=isAdmin()?viewDepartment:(userProfile?.department||employees[0]?.department||"");
 $("sheetTitle").textContent=`${titleDept||"All departments"} schedule`.toUpperCase();
 const isWeekend=d=>d.getDay()===0||d.getDay()===6;
 const headerCells=dates.map(d=>`<th class="day-head${isWeekend(d)?" weekend":""}"><span class="dow">${d.toLocaleDateString("en-US",{weekday:"short"}).toUpperCase()}</span><span class="dom">${d.getDate()}</span></th>`).join("");
 $("sheetHead").innerHTML=`<tr><th class="staff-head">STAFF</th>${headerCells}<th class="count-head">DO</th></tr>`;
 if(!employees.length){$("sheetBody").innerHTML=`<tr><td colspan="${dates.length+2}" class="loading">${viewDepartment?`No employees in ${safeText(viewDepartment)} yet.`:"No employees yet."} Select “Add employee” to get started.</td></tr>`;}
 else{$("sheetBody").innerHTML=employees.map(emp=>{let doCount=0;const cells=dates.map(d=>{const shift=getShiftFor(emp.id,d),key=dateKey(d),attrs=`data-cell-edit="1" data-employee="${safeText(emp.id)}" data-date="${key}"`;if(!shift){doCount++;return `<td class="off-cell editable-cell" ${attrs} title="Click to select · double-click to edit · Ctrl+click to select several">DO</td>`}if(shift.type==="custom")return `<td class="shift-cell shift-purple editable-cell" ${attrs} title="${safeText(shift.label||"Custom schedule")} · Click to select · double-click to edit · Ctrl+click to select several">${safeText(shift.label||"CUSTOM")}</td>`;return `<td class="shift-cell ${colorClass(shift)} editable-cell" ${attrs} title="${safeText(formatTime(shift.start)+" - "+formatTime(shift.end))} · Click to select · double-click to edit · Ctrl+click to select several">${safeText(shiftCode(shift))}</td>`}).join("");const i=employees.indexOf(emp),move=canManage()?`<span class="row-move no-print"><button type="button" class="row-move-btn" data-move="-1" data-id="${safeText(emp.id)}" title="Move up" aria-label="Move ${safeText(emp.name)} up" ${i===0?"disabled":""}>▲</button><button type="button" class="row-move-btn" data-move="1" data-id="${safeText(emp.id)}" title="Move down" aria-label="Move ${safeText(emp.name)} down" ${i===employees.length-1?"disabled":""}>▼</button></span>`:"";return `<tr><td data-employee-id="${safeText(emp.id)}" class="staff-name${canManage()?" has-move":""}${isAdmin()?" can-edit":""}"${isAdmin()?' title="Click to edit · drag to reorder"':canManage()?' title="Drag to reorder"':""}><div class="staff-inner"><span class="staff-icon" aria-hidden="true"><svg class="icon" viewBox="0 0 24 24"><path d="M19 21v-2a4 4 0 0 0-4-4H9a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/></svg></span><span class="staff-label">${safeText(emp.name)}</span>${move}</div></td>${cells}<td class="count-cell">${doCount}</td></tr>`}).join("")}
 fitStaffColumn();
 if(typeof selectedCells!=="undefined"){const valid=new Set();document.querySelectorAll("#sheetBody [data-cell-edit]").forEach(c=>valid.add(`${c.dataset.employee}|${c.dataset.date}`));[...selectedCells].forEach(k=>{if(!valid.has(k))selectedCells.delete(k)});refreshSelectionUI();}
 $("employeeCount").textContent=`${employees.length} employee${employees.length===1?"":"s"}`;
 renderLegend();
}
// Size the STAFF column to the longest name (within limits); longer names wrap instead of spilling into the date cells.
let measureCtx;
function fitStaffColumn(){
 const head=document.querySelector("#sheetHead th.staff-head");if(!head)return;
 const cells=[...document.querySelectorAll("#sheetBody td.staff-name")];
 let width=170;
 if(cells.length){
  measureCtx??=document.createElement("canvas").getContext("2d");
  const cs=getComputedStyle(cells[0]);measureCtx.font=`${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`;
  const padding=(parseFloat(cs.paddingLeft)||0)+(parseFloat(cs.paddingRight)||0)+(canManage()?66:44);
  const longest=Math.max(...employees.map(e=>measureCtx.measureText((e.name||"").toUpperCase()).width));
  width=Math.min(280,Math.max(170,Math.ceil(longest+padding)));
 }
 head.style.width=width+"px";
}
// ---- Shift options per department ----
const BUILTIN_SHIFTS=[{label:"6 AM – 2 PM",start:"06:00",end:"14:00"},{label:"8 AM – 4 PM",start:"08:00",end:"16:00"},{label:"9 AM – 5 PM",start:"09:00",end:"17:00"},{label:"2 PM – 10 PM",start:"14:00",end:"22:00"}];
// Saved shift options for a department: those saved for "All departments" plus that department's own.
// With no department (the All departments view) every saved option counts.
function shiftsForDepartments(depts){
 const list=depts.filter(d=>d!==undefined);
 return shiftTemplates.filter(t=>{const d=(t.department||"").trim();return !d||!list.length||list.every(x=>x===d)});
}
function viewDepartments(){if(isAdmin())return viewDepartment?[viewDepartment]:[];const d=userProfile?.department||employees[0]?.department;return d?[d]:[]}
function renderShiftRadios(depts){
 const seen=new Set(),options=[];
 [...BUILTIN_SHIFTS,...shiftsForDepartments(depts)].forEach(t=>{const k=`${t.start}|${t.end}`;if(seen.has(k)||!t.start||!t.end)return;seen.add(k);options.push(t)});
 const times=t=>`${formatTime(t.start)} – ${formatTime(t.end)}`;
 $("cellShiftOptions").innerHTML='<legend>Shift</legend>'+options.map(t=>{const label=(t.label||"").replace(/\s-\s/g," – ");const showTimes=label.replace(/\s/g,"").toUpperCase()!==times(t).replace(/\s/g,"").toUpperCase();return `<label class="shift-radio"><input type="radio" name="cellShiftPreset" value="${t.start}|${t.end}"><span class="shift-dot ${colorClass(t)}"></span><span class="shift-text"><span>${safeText(label||times(t))}</span>${showTimes?`<small>${safeText(times(t))}</small>`:""}</span></label>`}).join("");
}
function renderLegend(){const seen=new Map();shiftsForDepartments(viewDepartments()).forEach(p=>{const key=`${p.start}|${p.end}`;if(!seen.has(key))seen.set(key,p)});$("legendItems").innerHTML=[...seen.values()].map(p=>{const cls=colorClass(p);return `<div class="legend-item"><span class="legend-swatch ${cls}"></span><span>${safeText(p.label)} (${shortTime(p.start)}-${shortTime(p.end)})</span></div>`}).join("")+`<div class="legend-item"><span class="legend-swatch shift-purple"></span><span>Custom assignment (e.g. YAKAP)</span></div>`}
function populateEmployees(){$("employeeSelect").innerHTML='<option value="">Select employee</option>'+employees.map(e=>`<option value="${safeText(e.id)}">${safeText(e.name)}${e.position?" — "+safeText(e.position):""}</option>`).join("")}
function populatePresets(){const select=$("shiftPresetSelect");select.innerHTML='<option value="">Select shift option</option>'+shiftTemplates.map((p,i)=>shiftsForDepartments(viewDepartments()).includes(p)?`<option value="${safeText(p.id||`local-${i}`)}">${safeText(p.label)} (${shortTime(p.start)}-${shortTime(p.end)})</option>`:"").join("");const name=$("shiftName"),old=name.value;name.innerHTML='<option>Regular</option><option>Morning</option><option>Afternoon</option><option>Night</option><option>Custom</option>'+shiftTemplates.map(p=>`<option>${safeText(p.label)}</option>`).join("");if([...name.options].some(o=>o.value===old))name.value=old}
function makeDayEditor(days={}){
 $("dayEditor").innerHTML=`<div class="day-edit-label"><span>DAY</span><span>TYPE</span><span>TIME IN</span><span>TIME OUT</span></div>`+DAYS.map(day=>{const v=days[day]||{};const on=!!v.enabled;const custom=v.type==="custom";return `<div class="day-edit-row" data-day="${day}"><label class="day-check"><input class="day-enabled" type="checkbox" ${on?"checked":""}>${day}</label><select class="assignment-type" ${on?"":"disabled"}><option value="regular" ${custom?"":"selected"}>Regular shift</option><option value="custom" ${custom?"selected":""}>Custom / no time</option></select><input class="time-in" type="time" value="${v.start||"08:00"}" ${on&&!custom?"":"disabled"}><input class="time-out" type="time" value="${v.end||"17:00"}" ${on&&!custom?"":"disabled"}><input class="custom-label" type="text" maxlength="35" placeholder="e.g. YAKAP" value="${safeText(v.label||"")}" ${on&&custom?"":"disabled"} aria-label="Custom assignment name"></div>`}).join("");
 document.querySelectorAll(".day-edit-row").forEach(row=>{
  const update=()=>{const enabled=row.querySelector(".day-enabled").checked,type=row.querySelector(".assignment-type").value;row.querySelector(".assignment-type").disabled=!enabled;row.querySelector(".time-in").disabled=!enabled||type==="custom";row.querySelector(".time-out").disabled=!enabled||type==="custom";row.querySelector(".custom-label").disabled=!enabled||type!=="custom";};
  row.querySelector(".day-enabled").addEventListener("change",update);row.querySelector(".assignment-type").addEventListener("change",update);update();
 });
}
function collectDays(){const result={};document.querySelectorAll(".day-edit-row").forEach(row=>{if(row.querySelector(".day-enabled").checked){const type=row.querySelector(".assignment-type").value;if(type==="custom")result[row.dataset.day]={enabled:true,type:"custom",label:row.querySelector(".custom-label").value.trim()};else result[row.dataset.day]={enabled:true,type:"regular",start:row.querySelector(".time-in").value,end:row.querySelector(".time-out").value,breakStart:"12:00"};}});return result}
function openModal(schedule=null){$("scheduleForm").reset();$("formError").textContent="";$("scheduleId").value=schedule?.id||"";$("modalTitle").textContent=schedule?"Edit employee schedule":"Assign employee schedule";$("saveBtn").textContent=schedule?"Update schedule":"Save schedule";$("employeeSelect").value=schedule?.employeeId||"";$("startDate").value=schedule?.startDate||dateKey(periodStart);$("endDate").value=schedule?.endDate||dateKey(periodEnd);$("shiftName").value=schedule?.shiftName||"Regular";$("notes").value=schedule?.notes||"";makeDayEditor(schedule?.days||{});$("scheduleModal").classList.remove("hidden")}
function openSimple(id){$(id).classList.remove("hidden")}function closeSimple(id){$(id).classList.add("hidden")}
async function loadData(){
 if(!currentUser||!userProfile) return;
 let employeeSnap, scheduleSnap, presetSnap;
 if(userProfile.role==="employee"){
   if(!userProfile.employeeId) throw new Error("Your account is missing its employeeId. Ask an administrator to link your account.");
   employeeSnap=await getDoc(doc(db,"employees",userProfile.employeeId));
   allEmployees=employeeSnap.exists()?[{id:employeeSnap.id,...employeeSnap.data()}]:[];
   scheduleSnap=await getDocs(query(collection(db,"schedules"),where("employeeId","==",userProfile.employeeId)));
   schedules=scheduleSnap.docs.map(d=>({id:d.id,...d.data()}));
   shiftTemplates=[];
 } else if(userProfile.role==="scheduler"){
   if(!userProfile.department) throw new Error("Your account has no department. Ask the administrator to update your user profile.");
   [employeeSnap,scheduleSnap,presetSnap]=await Promise.all([getDocs(query(collection(db,"employees"),where("department","==",userProfile.department))),getDocs(query(collection(db,"schedules"),where("department","==",userProfile.department))),getDocs(collection(db,"shiftTemplates"))]);
   allEmployees=employeeSnap.docs.map(d=>({id:d.id,...d.data()})).filter(e=>e.active!==false).sort(compareEmployees);
   schedules=scheduleSnap.docs.map(d=>({id:d.id,...d.data()}));
   shiftTemplates=presetSnap.empty?presetDefaults():presetSnap.docs.map(d=>({id:d.id,...d.data()}));
 } else {
   [employeeSnap,scheduleSnap,presetSnap]=await Promise.all([getDocs(collection(db,"employees")),getDocs(collection(db,"schedules")),getDocs(collection(db,"shiftTemplates"))]);
   allEmployees=employeeSnap.docs.map(d=>({id:d.id,...d.data()})).filter(e=>e.active!==false).sort(compareEmployees);
   schedules=scheduleSnap.docs.map(d=>({id:d.id,...d.data()}));
   shiftTemplates=presetSnap.empty?presetDefaults():presetSnap.docs.map(d=>({id:d.id,...d.data()}));
   await loadDepartments();
 }
 applyDepartmentView();
 populateEmployees();populatePresets();renderSheet();renderSavedSchedules();
 $("connectionText").textContent="Firebase connected";$("connectionText").classList.add("online");
 $("userRole").textContent=`${userProfile.role.toUpperCase()}${userProfile.department?" · "+userProfile.department:""} · ${currentUser.email||""}`;
 $("openEmployeeBtn").classList.toggle("hidden",!isAdmin());
 $("openManageEmployeesBtn").classList.toggle("hidden",!isAdmin());
 $("openManageUsersBtn").classList.toggle("hidden",!isAdmin());
 $("openUserBtn").classList.toggle("hidden",!isAdmin());
 $("openPresetBtn").classList.toggle("hidden",!canManage());
 $("openDepartmentsBtn").classList.toggle("hidden",!isAdmin());
 $("departmentViewField").classList.toggle("hidden",!isAdmin());
 $("openScheduleBtn").classList.toggle("hidden",!canManage());
 if(userProfile.role==="employee") { $("employeeCount").textContent="Your schedule"; }
}
async function addEmployee(e){e.preventDefault();if(!isAdmin()){showToast("Administrator access required.");return}const name=$("newEmployeeName").value.trim(),position=$("newEmployeePosition").value.trim(),department=$("newEmployeeDepartment").value.trim();$("employeeError").textContent="";if(!name){$("employeeError").textContent="Enter an employee name.";return}if(!department){$("employeeError").textContent="Choose a department. To add a new one, use Departments first.";return}if(allEmployees.some(x=>x.name.toLowerCase()===name.toLowerCase())){$("employeeError").textContent="Employee already exists.";return}try{const order=Math.max(-1,...allEmployees.map(x=>Number.isFinite(x.order)?x.order:-1))+1;await addDoc(collection(db,"employees"),{name,position,department,active:true,order,createdAt:serverTimestamp()});$("employeeForm").reset();closeSimple("employeeModal");await loadData();showToast("Employee added.")}catch(err){console.error(err);$("employeeError").textContent="Unable to add employee. Check Firestore rules."}}
let movingRow=false;
async function moveEmployee(empId,dir){const i=employees.findIndex(e=>e.id===empId);await reorderEmployee(i,i+dir)}
async function reorderEmployee(from,to){
 if(!canManage()||movingRow)return;
 if(from<0||to<0||from>=employees.length||to>=employees.length||from===to)return;
 const previous=employees.map(e=>({id:e.id,order:e.order}));
 // Reuse the order numbers these rows already hold, so reordering one department
 // never shifts employees of other departments. Fall back to a fresh run of numbers
 // when some rows have no order yet or share one.
 const current=employees.map(e=>e.order),finite=current.filter(Number.isFinite);
 const slots=finite.length===current.length&&new Set(finite).size===finite.length?[...finite].sort((x,y)=>x-y):current.map((_,i)=>(finite.length?Math.min(...finite):0)+i);
 const [moved]=employees.splice(from,1);employees.splice(to,0,moved);
 const changed=[];employees.forEach((e,idx)=>{if(e.order!==slots[idx]){e.order=slots[idx];changed.push(e)}});
 renderSheet();populateEmployees();movingRow=true;
 try{const batch=writeBatch(db);changed.forEach(e=>batch.update(doc(db,"employees",e.id),{order:e.order}));await batch.commit();}
 catch(err){console.error(err);previous.forEach(p=>{const e=employees.find(x=>x.id===p.id);if(e)e.order=p.order});employees.sort(compareEmployees);renderSheet();populateEmployees();showToast(isAdmin()?"Unable to save the new order. Check Firestore rules.":"Unable to save the new order. Ask the administrator to publish the latest Firestore rules.");}
 finally{movingRow=false;}
}
// Drag a staff name to reorder rows. Pointer events work for mouse, pen and touch.
let rowDrag=null,suppressNameClick=0;
function clearDropMarks(){document.querySelectorAll("#sheetBody tr.drop-before,#sheetBody tr.drop-after").forEach(r=>r.classList.remove("drop-before","drop-after"))}
function initRowDrag(){
 const body=$("sheetBody");
 body.addEventListener("pointerdown",e=>{
  const cell=e.target.closest("td.staff-name.has-move");
  if(!cell||e.target.closest(".row-move-btn")||e.button!==0||movingRow||!canManage())return;
  const row=cell.parentElement;rowDrag={from:[...body.rows].indexOf(row),row,cell,startY:e.clientY,active:false,insert:null,pointerId:e.pointerId};
  cell.setPointerCapture(e.pointerId);
 });
 body.addEventListener("pointermove",e=>{
  if(!rowDrag||e.pointerId!==rowDrag.pointerId)return;
  if(!rowDrag.active){if(Math.abs(e.clientY-rowDrag.startY)<5)return;rowDrag.active=true;rowDrag.row.classList.add("dragging");document.body.classList.add("row-dragging")}
  e.preventDefault();
  const rows=[...body.rows];let insert=rows.findIndex(r=>{const b=r.getBoundingClientRect();return e.clientY<b.top+b.height/2});if(insert<0)insert=rows.length;
  rowDrag.insert=insert;clearDropMarks();
  if(insert===rowDrag.from||insert===rowDrag.from+1)return;
  if(insert<rows.length)rows[insert].classList.add("drop-before");else rows[rows.length-1].classList.add("drop-after");
 });
 const end=e=>{
  if(!rowDrag||e.pointerId!==rowDrag.pointerId)return;
  const d=rowDrag;rowDrag=null;if(d.active)suppressNameClick=Date.now();clearDropMarks();d.row.classList.remove("dragging");document.body.classList.remove("row-dragging");
  if(d.cell.hasPointerCapture?.(e.pointerId))d.cell.releasePointerCapture(e.pointerId);
  if(!d.active||d.insert===null||e.type==="pointercancel")return;
  const to=d.insert>d.from?d.insert-1:d.insert;
  if(to!==d.from)reorderEmployee(d.from,to);
 };
 body.addEventListener("pointerup",end);body.addEventListener("pointercancel",end);
}
function openEditEmployee(empId){
 if(!isAdmin()){showToast("Only administrators can edit employees.");return;}
 const emp=allEmployees.find(e=>e.id===empId);if(!emp)return;
 $("editEmployeeId").value=empId;$("editEmployeeName").value=emp.name||"";$("editEmployeeError").textContent="";
 fillDepartmentSelect($("editEmployeeDepartment"),(emp.department||"").trim());toggleEmployeeDeptNote();
 openSimple("editEmployeeModal");$("editEmployeeName").focus();$("editEmployeeName").select();
}
function toggleEmployeeDeptNote(){const emp=allEmployees.find(x=>x.id===$("editEmployeeId").value);$("editEmployeeDeptNote").classList.toggle("hidden",!emp||$("editEmployeeDepartment").value===(emp.department||"").trim());}
async function saveEmployeeEdit(e){
 e.preventDefault();if(!isAdmin()){showToast("Administrator access required.");return;}
 const empId=$("editEmployeeId").value,emp=allEmployees.find(x=>x.id===empId);if(!emp)return;
 const name=$("editEmployeeName").value.trim(),department=$("editEmployeeDepartment").value;$("editEmployeeError").textContent="";
 if(!name){$("editEmployeeError").textContent="Enter an employee name.";return;}
 if(!department){$("editEmployeeError").textContent="Choose a department.";return;}
 if(allEmployees.some(x=>x.id!==empId&&(x.name||"").toLowerCase()===name.toLowerCase())){$("editEmployeeError").textContent="Another employee already has this name.";return;}
 const nameChanged=name!==emp.name,deptChanged=department!==(emp.department||"").trim();
 if(!nameChanged&&!deptChanged){closeSimple("editEmployeeModal");return;}
 const btn=$("saveEditEmployeeBtn");btn.disabled=true;btn.textContent="Saving…";
 try{
  const writes=[[doc(db,"employees",empId),{name,department,updatedAt:serverTimestamp()}]];
  let moved={schedules:0,logins:0};
  if(deptChanged){
   // Keep this employee's schedules and linked employee login in the same department,
   // so the department view and department schedulers still find them.
   const [scheduleSnap,userSnap]=await Promise.all([getDocs(query(collection(db,"schedules"),where("employeeId","==",empId))),getDocs(query(collection(db,"users"),where("employeeId","==",empId)))]);
   scheduleSnap.docs.forEach(d=>writes.push([d.ref,{department,updatedAt:serverTimestamp()}]));
   userSnap.docs.forEach(d=>writes.push([d.ref,{department,role:d.data().role}]));
   moved={schedules:scheduleSnap.size,logins:userSnap.size};
  }
  for(let i=0;i<writes.length;i+=450){const batch=writeBatch(db);writes.slice(i,i+450).forEach(([r,data])=>batch.update(r,data));await batch.commit();}
  closeSimple("editEmployeeModal");await loadData();renderEmployeeList();
  if(deptChanged){const extra=[moved.schedules?`${moved.schedules} schedule${moved.schedules===1?"":"s"}`:"",moved.logins?`${moved.logins} linked login${moved.logins===1?"":"s"}`:""].filter(Boolean).join(" and ");showToast(`${name} moved to ${department}${extra?` with ${extra}`:""}.`);}
  else showToast("Employee name updated.");
 }catch(err){console.error(err);$("editEmployeeError").textContent="Unable to save changes. Check Firestore rules.";}
 finally{btn.disabled=false;btn.textContent="Save changes";}
}
function renderEmployeeList(){
 const host=$("employeeList");if(!host)return;
 if(!allEmployees.length){host.innerHTML='<span class="saved-empty">No employees yet.</span>';return;}
 host.innerHTML=allEmployees.map(emp=>{const count=schedules.filter(s=>s.employeeId===emp.id).length;return `<div class="saved-item"><div><strong>${safeText(emp.name)}</strong><small>${safeText(emp.position||"No position")} · ${safeText(emp.department||"No department")}</small><small>${count} saved schedule${count===1?"":"s"}</small></div><div class="saved-actions"><button class="btn btn-light employee-edit" data-id="${safeText(emp.id)}">Edit</button><button class="btn btn-danger employee-delete" data-id="${safeText(emp.id)}">Delete</button></div></div>`}).join("");
 host.querySelectorAll(".employee-edit").forEach(btn=>btn.addEventListener("click",()=>openEditEmployee(btn.dataset.id)));
 host.querySelectorAll(".employee-delete").forEach(btn=>btn.addEventListener("click",()=>deleteEmployee(btn.dataset.id,btn)));
}
async function deleteEmployee(empId,btn){
 if(!isAdmin()){showToast("Administrator access required.");return;}
 const emp=allEmployees.find(x=>x.id===empId);if(!emp)return;
 const scheduleCount=schedules.filter(s=>s.employeeId===empId).length;
 if(!confirm(`Delete ${emp.name}?\n\nThis permanently removes the employee record, ${scheduleCount} saved schedule${scheduleCount===1?"":"s"}, and any employee login profile linked to them. This cannot be undone.`))return;
 $("manageEmployeesError").textContent="";btn.disabled=true;btn.textContent="Deleting…";
 try{
  // Look up schedules and linked user profiles from Firestore, not the local cache, so nothing is left orphaned.
  const [scheduleSnap,userSnap]=await Promise.all([getDocs(query(collection(db,"schedules"),where("employeeId","==",empId))),getDocs(query(collection(db,"users"),where("employeeId","==",empId)))]);
  const refs=[...scheduleSnap.docs.map(d=>d.ref),...userSnap.docs.filter(d=>d.id!==currentUser?.uid).map(d=>d.ref)];
  // Firestore batches allow 500 writes; delete dependents first and the employee record last.
  for(let i=0;i<refs.length;i+=450){const batch=writeBatch(db);refs.slice(i,i+450).forEach(r=>batch.delete(r));await batch.commit();}
  await deleteDoc(doc(db,"employees",empId));
  await loadData();renderEmployeeList();
  const linked=userSnap.size;
  showToast(`${emp.name} deleted${linked?` (${linked} linked login profile${linked===1?"":"s"} removed)`:""}.`);
 }catch(err){console.error(err);$("manageEmployeesError").textContent="Unable to delete employee. Check Firestore rules.";btn.disabled=false;btn.textContent="Delete";}
}
let userAccounts=[];
const ROLE_LABELS={admin:"Administrator",scheduler:"Department scheduler",employee:"Employee"};
async function openManageUsers(){
 if(!isAdmin()){showToast("Administrator access required.");return;}
 $("manageUsersError").textContent="";$("userList").innerHTML='<span class="saved-empty">Loading users…</span>';openSimple("manageUsersModal");
 try{const snap=await getDocs(collection(db,"users"));userAccounts=snap.docs.map(d=>({id:d.id,...d.data()})).sort((x,y)=>(x.name||"").localeCompare(y.name||""));renderUserList();}
 catch(err){console.error(err);$("userList").innerHTML="";$("manageUsersError").textContent="Unable to load users. Check Firestore rules.";}
}
function renderUserList(){
 const host=$("userList");
 if(!userAccounts.length){host.innerHTML='<span class="saved-empty">No user accounts yet.</span>';return;}
 host.innerHTML=userAccounts.map(u=>{const self=u.id===currentUser?.uid;const linked=u.role==="employee"?` · linked to ${safeText(employeeName(u.employeeId))}`:"";return `<div class="saved-item"><div><strong>${safeText(u.name||"Unnamed user")}${self?" (you)":""}</strong><small>${safeText(u.email||"")}</small><small>${safeText(ROLE_LABELS[u.role]||u.role||"No role")}${u.department?" · "+safeText(u.department):""}${linked}</small></div>${self?'<small>You cannot change or delete your own account</small>':`<div class="saved-actions"><button class="btn btn-light user-edit" data-id="${safeText(u.id)}">Edit access</button><button class="btn btn-danger user-delete" data-id="${safeText(u.id)}">Delete</button></div>`}</div>`}).join("");
 host.querySelectorAll(".user-edit").forEach(btn=>btn.addEventListener("click",()=>openEditUser(btn.dataset.id)));
 host.querySelectorAll(".user-delete").forEach(btn=>btn.addEventListener("click",()=>deleteUserAccount(btn.dataset.id,btn)));
}
function toggleEditUserFields(){
 const role=$("editUserRole").value;const empty=$("editUserDepartment").querySelector('option[value=""]');if(empty)empty.textContent=role==="admin"?"No department":"Select department";
 $("editLinkEmployeeField").classList.toggle("hidden",role!=="employee");
 $("editUserDepartmentLabel").textContent=role==="admin"?"Department (optional)":"Department";
}
function openEditUser(uid){
 if(!isAdmin()){showToast("Administrator access required.");return;}
 const u=userAccounts.find(x=>x.id===uid);if(!u||uid===currentUser?.uid)return;
 $("editUserId").value=uid;$("editUserError").textContent="";
 $("editUserSubtitle").textContent=`${u.name||"Unnamed user"}${u.email?" · "+u.email:""}`;
 $("editUserRole").value=["admin","scheduler","employee"].includes(u.role)?u.role:"scheduler";
 fillDepartmentSelect($("editUserDepartment"),u.department||"",{allowEmpty:true});
 $("editLinkEmployeeSelect").innerHTML='<option value="">Select employee</option>'+allEmployees.map(emp=>`<option value="${safeText(emp.id)}">${safeText(emp.name)}${emp.department?" — "+safeText(emp.department):""}</option>`).join("");
 $("editLinkEmployeeSelect").value=u.employeeId&&allEmployees.some(e=>e.id===u.employeeId)?u.employeeId:"";
 toggleEditUserFields();openSimple("editUserModal");
}
async function saveUserAccess(e){
 e.preventDefault();if(!isAdmin()){showToast("Administrator access required.");return;}
 const uid=$("editUserId").value,u=userAccounts.find(x=>x.id===uid);if(!u||uid===currentUser?.uid)return;
 const role=$("editUserRole").value,department=$("editUserDepartment").value.trim(),employeeId=$("editLinkEmployeeSelect").value;
 $("editUserError").textContent="";
 if(role!=="admin"&&!department){$("editUserError").textContent="Choose a department.";return;}
 if(role==="employee"&&!employeeId){$("editUserError").textContent="Select the employee record to link.";return;}
 if(role==="employee"&&allEmployees.find(x=>x.id===employeeId)?.department!==department){$("editUserError").textContent="The linked employee must belong to the selected department.";return;}
 const name=u.name||u.email||"this user";
 if(role==="admin"&&u.role!=="admin"&&!confirm(`Make ${name} an administrator?\n\nAdministrators have full access: they can add, edit and delete employees, schedules, shift options and other users in every department.`))return;
 if(u.role==="admin"&&role!=="admin"&&!confirm(`Remove administrator access from ${name}?`))return;
 const changes={role,department:department||deleteField(),employeeId:role==="employee"?employeeId:deleteField(),updatedAt:serverTimestamp()};
 const btn=$("saveEditUserBtn");btn.disabled=true;btn.textContent="Saving…";
 try{
  await updateDoc(doc(db,"users",uid),changes);
  Object.assign(u,{role,department:department||undefined,employeeId:role==="employee"?employeeId:undefined});
  if(!u.department)delete u.department;if(!u.employeeId)delete u.employeeId;
  closeSimple("editUserModal");renderUserList();showToast(`${name} is now ${{admin:"an administrator",scheduler:"a department scheduler",employee:"an employee"}[role]}.`);
 }catch(err){console.error(err);$("editUserError").textContent="Unable to save changes. Check Firestore rules.";}
 finally{btn.disabled=false;btn.textContent="Save changes";}
}
async function deleteUserAccount(uid,btn){
 if(!isAdmin()){showToast("Administrator access required.");return;}
 const u=userAccounts.find(x=>x.id===uid);if(!u||uid===currentUser?.uid)return;
 const adminWarning=u.role==="admin"?"\n\nThis user is an administrator and will lose all admin access.":"";
 if(!confirm(`Delete user ${u.name||u.email}?${adminWarning}\n\nThey will no longer be able to use the scheduler. Their Firebase sign-in account (${u.email||"no email"}) must be removed separately in Firebase Console → Authentication → Users.`))return;
 $("manageUsersError").textContent="";btn.disabled=true;btn.textContent="Deleting…";
 try{await deleteDoc(doc(db,"users",uid));userAccounts=userAccounts.filter(x=>x.id!==uid);renderUserList();showToast("User deleted. Remove their sign-in in Firebase Console.");}
 catch(err){console.error(err);btn.disabled=false;btn.textContent="Delete";$("manageUsersError").textContent="Unable to delete user. Check Firestore rules.";}
}
// ---- Departments: list, add/delete, and the department view ----
const DEPT_KEY="scheduler.viewDepartment";
async function loadDepartments(){
 try{const snap=await getDocs(collection(db,"departments"));departments=snap.docs.map(d=>({id:d.id,...d.data()})).filter(d=>typeof d.name==="string"&&d.name.trim());departmentsUnavailable=false;}
 catch(err){console.warn("Departments could not be loaded; publish the latest Firestore rules.",err);departments=[];departmentsUnavailable=true;}
}
// Saved departments plus any department already used by an employee (so older data still shows up).
function departmentNames(){
 const names=new Map();
 departments.forEach(d=>names.set(d.name.trim(),true));
 allEmployees.forEach(e=>{const n=(e.department||"").trim();if(n)names.set(n,true)});
 return [...names.keys()].sort((a,b)=>a.localeCompare(b));
}
function applyDepartmentView(){
 if(isAdmin()){
  if(!viewDepartment){try{viewDepartment=localStorage.getItem(DEPT_KEY)||""}catch{}}
  if(viewDepartment&&!departmentNames().includes(viewDepartment))viewDepartment="";
  const sel=$("departmentView");
  sel.innerHTML='<option value="">All departments</option>'+departmentNames().map(n=>`<option value="${safeText(n)}">${safeText(n)}</option>`).join("");
  sel.value=viewDepartment;
 }else viewDepartment="";
 employees=viewDepartment?allEmployees.filter(e=>(e.department||"").trim()===viewDepartment):allEmployees.slice();
}
function setDepartmentView(name){
 viewDepartment=name||"";try{localStorage.setItem(DEPT_KEY,viewDepartment)}catch{}
 if(typeof clearSelection==="function")clearSelection();
 applyDepartmentView();populateEmployees();populatePresets();renderSheet();renderSavedSchedules();
}
function fillDepartmentSelect(sel,current,{allowEmpty=false,emptyLabel="Select department"}={}){
 const names=departmentNames();if(current&&!names.includes(current))names.push(current);
 sel.innerHTML=`<option value="">${allowEmpty?"No department":emptyLabel}</option>`+names.map(n=>`<option value="${safeText(n)}">${safeText(n)}</option>`).join("");
 sel.value=current||"";
}
function renderDepartmentList(){
 const host=$("departmentList"),names=departmentNames();
 $("departmentRulesNote").classList.toggle("hidden",!departmentsUnavailable);
 if(!names.length){host.innerHTML='<span class="saved-empty">No departments yet. Add one above.</span>';return;}
 host.innerHTML=names.map(n=>{const count=allEmployees.filter(e=>(e.department||"").trim()===n).length,stored=departments.find(d=>d.name.trim()===n);
  const del=count?`<button class="btn btn-danger" disabled title="Move or delete its employees first">Delete</button>`:stored?`<button class="btn btn-danger dept-delete" data-id="${safeText(stored.id)}">Delete</button>`:"";
  return `<div class="saved-item"><div><strong>${safeText(n)}</strong><small>${count} employee${count===1?"":"s"}</small></div><div class="saved-actions"><button class="btn btn-light dept-view" data-name="${safeText(n)}">View schedule</button>${del}</div></div>`}).join("");
 host.querySelectorAll(".dept-view").forEach(b=>b.addEventListener("click",()=>{closeSimple("departmentsModal");setDepartmentView(b.dataset.name)}));
 host.querySelectorAll(".dept-delete").forEach(b=>b.addEventListener("click",()=>deleteDepartment(b.dataset.id,b)));
}
async function addDepartment(e){
 e.preventDefault();if(!isAdmin())return;
 const name=$("newDepartmentName").value.trim().replace(/\s+/g," ");$("departmentError").textContent="";
 if(!name){$("departmentError").textContent="Enter a department name.";return;}
 if(departmentNames().some(n=>n.toLowerCase()===name.toLowerCase())){$("departmentError").textContent="That department already exists.";return;}
 const btn=$("addDepartmentBtn");btn.disabled=true;
 try{const ref=await addDoc(collection(db,"departments"),{name,createdAt:serverTimestamp()});departments.push({id:ref.id,name});$("newDepartmentName").value="";applyDepartmentView();renderDepartmentList();showToast(`${name} added.`);}
 catch(err){console.error(err);$("departmentError").textContent="Unable to add the department. Publish the latest Firestore rules (see README).";}
 finally{btn.disabled=false;}
}
async function deleteDepartment(id,btn){
 if(!isAdmin())return;const d=departments.find(x=>x.id===id);if(!d)return;
 if(!confirm(`Delete the department "${d.name}"?`))return;
 btn.disabled=true;
 try{await deleteDoc(doc(db,"departments",id));departments=departments.filter(x=>x.id!==id);if(viewDepartment===d.name.trim())setDepartmentView("");else applyDepartmentView();renderDepartmentList();showToast(`${d.name} deleted.`);}
 catch(err){console.error(err);btn.disabled=false;$("departmentError").textContent="Unable to delete the department. Check Firestore rules.";}
}
function populateUserEmployeeOptions(){const linked=allEmployees.map(emp=>`<option value="${safeText(emp.id)}">${safeText(emp.name)}${emp.department?" — "+safeText(emp.department):""}</option>`).join("");$("linkEmployeeSelect").innerHTML='<option value="">Select employee</option>'+linked;}
function toggleEmployeeLink(){const role=$("newUserRole").value,employeeRole=role==="employee";$("linkEmployeeField").classList.toggle("hidden",!employeeRole);$("linkEmployeeSelect").required=employeeRole;$("newUserDepartment").required=role!=="admin";const empty=$("newUserDepartment").querySelector('option[value=""]');if(empty)empty.textContent=role==="admin"?"No department":"Select department";$("newUserDepartmentLabel").textContent=role==="admin"?"Department (optional)":"Department";}
async function addDepartmentUser(e){e.preventDefault();if(!isAdmin()){showToast("Administrator access required.");return;}const name=$("newUserName").value.trim(),email=$("newUserEmail").value.trim(),password=$("newUserPassword").value,department=$("newUserDepartment").value.trim(),role=$("newUserRole").value,employeeId=$("linkEmployeeSelect").value;$("userError").textContent="";if(!name||!email){$("userError").textContent="Complete all required fields.";return;}if(!department&&role!=="admin"){$("userError").textContent="Choose a department. To add a new one, use Departments first.";return;}if(password.length<8){$("userError").textContent="Password must contain at least 8 characters.";return;}if(role==="employee"&&!employeeId){$("userError").textContent="Select the employee record to link.";return;}if(role==="employee"&&allEmployees.find(x=>x.id===employeeId)?.department!==department){$("userError").textContent="The linked employee must belong to the selected department.";return;}if(role==="admin"&&!confirm(`Create ${name} as an administrator?\n\nAdministrators have full access: they can add, edit and delete employees, schedules, shift options and other users in every department.`))return;const btn=$("createUserBtn");btn.disabled=true;btn.textContent="Creating account…";let secondaryApp,secondaryAuth;try{const {initializeApp,getApps}=await import("https://www.gstatic.com/firebasejs/10.14.1/firebase-app.js");const {getAuth,createUserWithEmailAndPassword,signOut}=await import("https://www.gstatic.com/firebasejs/10.14.1/firebase-auth.js");secondaryApp=getApps().find(a=>a.name==="UserAccountCreation")||initializeApp(firebaseConfig,"UserAccountCreation");secondaryAuth=getAuth(secondaryApp);const credential=await createUserWithEmailAndPassword(secondaryAuth,email,password);const profile={name,email,role,createdAt:serverTimestamp()};if(department)profile.department=department;if(role==="employee")profile.employeeId=employeeId;await import("https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore.js").then(({setDoc})=>setDoc(doc(db,"users",credential.user.uid),profile));await signOut(secondaryAuth);$("userForm").reset();toggleEmployeeLink();closeSimple("userModal");showToast(role==="admin"?"Administrator account created.":"User account created and department assigned.");}catch(err){console.error(err);$("userError").textContent=err?.code==="auth/email-already-in-use"?"This email already has a Firebase Authentication account.":(err?.message||"Unable to create user. Check Firebase Authentication and Firestore rules.");}finally{btn.disabled=false;btn.textContent="Create user account";}}
async function addPreset(e){e.preventDefault();if(!canManage()){showToast("You have view-only access.");return}const label=$("presetLabel").value.trim(),start=$("presetStart").value,end=$("presetEnd").value;$("presetError").textContent="";if(!label||!start||!end||end<=start){$("presetError").textContent="Enter a label and valid same-day time range.";return}const department=isAdmin()?$("presetDepartment").value:ownDepartment();if(!department&&!isAdmin()){$("presetError").textContent="Your account has no department. Ask the administrator to assign one.";return}if(shiftTemplates.some(p=>p.id&&p.label.toLowerCase()===label.toLowerCase()&&(p.department||"")===department)){$("presetError").textContent=`A shift option with this name already exists${department?" for "+department:""}.`;return}try{const data={label,start,end,createdAt:serverTimestamp()};if(department)data.department=department;await addDoc(collection(db,"shiftTemplates"),data);await loadData();closeSimple("presetModal");$("presetForm").reset();showToast("Shift option saved.")}catch(err){console.error(err);$("presetError").textContent=isAdmin()?"Unable to save shift option.":"Unable to save shift option. Ask the administrator to publish the latest Firestore rules."}}
function applyPreset(){const p=shiftTemplates.find((x,i)=>(x.id||`local-${i}`)===$("shiftPresetSelect").value);if(!p)return;if(![...$("shiftName").options].some(o=>o.value===p.label)){const o=document.createElement("option");o.textContent=p.label;$("shiftName").append(o)}$("shiftName").value=p.label;document.querySelectorAll(".day-edit-row").forEach(row=>{if(row.querySelector(".day-enabled").checked&&row.querySelector(".assignment-type").value==="regular"){row.querySelector(".time-in").value=p.start;row.querySelector(".time-out").value=p.end}})}
function validate(data){if(!data.employeeId)return"Select an employee.";if(!data.startDate||!data.endDate)return"Select a start and end date.";if(data.endDate<data.startDate)return"End date cannot be earlier than start date.";if(!Object.keys(data.days).length)return"Select at least one working day.";for(const[day,v]of Object.entries(data.days)){if(v.type==="custom"&&!v.label)return`${day}: enter a custom assignment name, e.g. YAKAP.`;if(v.type!=="custom"&&(!v.start||!v.end||v.end<=v.start))return`${day}: time-out must be later than time-in.`;}return""}
async function saveSchedule(e){e.preventDefault();if(!canManage()){showToast("Schedule permission required.");return}const selectedEmployee=employees.find(x=>x.id===$("employeeSelect").value);const data={employeeId:$("employeeSelect").value,department:selectedEmployee?.department||userProfile.department||"",startDate:$("startDate").value,endDate:$("endDate").value,shiftName:$("shiftName").value,days:collectDays(),notes:$("notes").value.trim(),updatedAt:serverTimestamp()};const id=$("scheduleId").value;const error=validate(data);if(error){$("formError").textContent=error;return}try{if(id)await updateDoc(doc(db,"schedules",id),data);else{data.createdAt=serverTimestamp();await addDoc(collection(db,"schedules"),data)}$("scheduleForm").reset();$("scheduleId").value="";$("scheduleModal").classList.add("hidden");await loadData();showToast(id?"Schedule updated.":"Schedule saved. Form cleared.")}catch(err){console.error(err);$("formError").textContent="Unable to save schedule. Check Firestore rules."}}
function visibleSchedules(){if(!viewDepartment)return schedules;const ids=new Set(employees.map(e=>e.id));return schedules.filter(s=>ids.has(s.employeeId))}
function renderSavedSchedules(){
 const host=$("savedSchedules");if(!host)return;
 if(!canManage()){host.innerHTML='<span class="saved-empty">Saved schedule editing is available to administrators and schedulers.</span>';return;}
 const list=visibleSchedules();
 if(!list.length){host.innerHTML=`<span class="saved-empty">No saved schedules${viewDepartment?" for "+safeText(viewDepartment):""} yet.</span>`;return;}
 const sorted=[...list].sort((x,y)=>(y.startDate||"").localeCompare(x.startDate||""));
 host.innerHTML=sorted.map(s=>`<div class="saved-item"><div><strong>${safeText(employeeName(s.employeeId))}</strong><small>${safeText(s.startDate||"")} to ${safeText(s.endDate||"")} · ${Object.keys(s.days||{}).length} assigned day(s)</small><small>${safeText(s.shiftName||"Schedule")}</small></div><div class="saved-actions"><button class="btn btn-light saved-edit" data-id="${safeText(s.id)}">Open / Edit</button>${isAdmin()?`<button class="btn btn-danger saved-delete" data-id="${safeText(s.id)}">Delete</button>`:""}</div></div>`).join("");
 host.querySelectorAll(".saved-delete").forEach(btn=>btn.addEventListener("click",()=>deleteSchedule(btn.dataset.id,btn)));
 host.querySelectorAll(".saved-edit").forEach(btn=>btn.addEventListener("click",()=>{const schedule=schedules.find(s=>s.id===btn.dataset.id);if(schedule){$("savedSchedulesModal").classList.add("hidden");openModal(schedule)}}));
}
async function deleteSchedule(id,btn){
 if(!isAdmin()){showToast("Administrator access required.");return;}
 const sch=schedules.find(s=>s.id===id);if(!sch)return;
 if(!confirm(`Delete the schedule for ${employeeName(sch.employeeId)} (${sch.startDate} to ${sch.endDate})?\n\nThis cannot be undone.`))return;
 btn.disabled=true;btn.textContent="Deleting…";
 try{await deleteDoc(doc(db,"schedules",id));await loadData();showToast("Schedule deleted.")}
 catch(err){console.error(err);btn.disabled=false;btn.textContent="Delete";showToast("Unable to delete schedule. Check Firestore rules.")}
}
function ownDepartment(){return (userProfile?.department||"").trim()}
function canEditPreset(p){return isAdmin()||(userProfile?.role==="scheduler"&&!!p.department&&p.department===ownDepartment())}
function renderPresetList(){
 const host=$("presetList");if(!host)return;
 const saved=shiftTemplates.filter(p=>p.id&&(isAdmin()||!p.department||p.department===ownDepartment()));
 if(!saved.length){host.innerHTML='<span class="saved-empty">No saved shift options yet. The built-in defaults are shown until you add one.</span>';return;}
 host.innerHTML=saved.map(p=>`<div class="saved-item"><div><strong>${safeText(p.label)}</strong><small>${safeText(formatTime(p.start))} – ${safeText(formatTime(p.end))} · ${safeText(p.department||"All departments")}</small></div>${canEditPreset(p)?`<button type="button" class="btn btn-danger preset-delete" data-id="${safeText(p.id)}">Delete</button>`:""}</div>`).join("");
 host.querySelectorAll(".preset-delete").forEach(btn=>btn.addEventListener("click",()=>deletePreset(btn.dataset.id,btn)));
}
async function deletePreset(id,btn){
 const p=shiftTemplates.find(x=>x.id===id);if(!p)return;
 if(!canEditPreset(p)){showToast(p.department?"You can only delete shift options for your own department.":"Only administrators can delete shift options for all departments.");return;}
 if(!confirm(`Delete shift option "${p.label}"?\n\nExisting schedules keep their times; only the reusable option is removed.`))return;
 btn.disabled=true;btn.textContent="Deleting…";
 try{await deleteDoc(doc(db,"shiftTemplates",id));await loadData();renderPresetList();showToast("Shift option deleted.")}
 catch(err){console.error(err);btn.disabled=false;btn.textContent="Delete";$("presetError").textContent="Unable to delete shift option. Check Firestore rules."}
}
// Quick shift radio buttons in the daily assignment editor
function syncCellShiftRadio(){const regular=$("cellAssignmentType").value==="regular",key=`${$("cellTimeIn").value}|${$("cellTimeOut").value}`;document.querySelectorAll('input[name="cellShiftPreset"]').forEach(r=>{r.checked=regular&&r.value===key})}
function applyCellShiftRadio(e){const[start,end]=e.target.value.split("|");$("cellTimeIn").value=start;$("cellTimeOut").value=end;$("cellEditError").textContent="";if($("cellAssignmentType").value!=="regular"){$("cellAssignmentType").value="regular";updateCellEditorFields();}}
function updateCellEditorFields(){const type=$("cellAssignmentType").value;$("cellRegularFields").classList.toggle("hidden",type!=="regular");$("cellCustomFields").classList.toggle("hidden",type!=="custom")}
function openCellEditor(empId,key){if(!canManage()){showToast("You have view-only access to this schedule.");return}const date=new Date(key+"T00:00:00"),dayName=DAYS[(date.getDay()+6)%7],schedule=findScheduleFor(empId,key),shift=getShiftFor(empId,date);$("cellEmployeeId").value=empId;$("cellDate").value=key;$("cellEditTitle").textContent=employeeName(empId);$("cellEditSubtitle").textContent=date.toLocaleDateString("en-US",{weekday:"long",month:"long",day:"numeric",year:"numeric"});$("cellEditError").textContent="";$("cellAssignmentType").value=!shift?"off":shift.type==="custom"?"custom":"regular";$("cellTimeIn").value=shift?.start||"08:00";$("cellTimeOut").value=shift?.end||"17:00";renderShiftRadios([(allEmployees.find(e=>e.id===empId)?.department||"").trim()]);syncCellShiftRadio();$("cellCustomName").value=shift?.label||"";$("cellEditForm").dataset.scheduleId=schedule?.id||"";$("cellEditForm").dataset.multi="";updateCellEditorFields();$("cellEditModal").classList.remove("hidden")}
async function saveCellAssignment(e){
 e.preventDefault();if(!canManage())return;
 const type=$("cellAssignmentType").value;let assignment;
 if(type==="regular"){const start=$("cellTimeIn").value,end=$("cellTimeOut").value;if(!start||!end||end<=start){$("cellEditError").textContent="Time-out must be later than time-in.";return}assignment={enabled:true,type:"regular",start,end,breakStart:"12:00"}}
 else if(type==="custom"){const label=$("cellCustomName").value.trim();if(!label){$("cellEditError").textContent="Enter a custom assignment name, e.g. YAKAP.";return}assignment={enabled:true,type:"custom",label}}
 else assignment={type:"off"};
 const multi=$("cellEditForm").dataset.multi==="1";
 const targets=multi?[...selectedCells].map(k=>k.split("|")):[[$("cellEmployeeId").value,$("cellDate").value]];
 const btn=$("saveCellEdit");btn.disabled=true;
 try{
  const record=await applyAssignments(targets,assignment);
  pushUndo(multi?`edit of ${targets.length} cells`:"cell edit",record,targets);
  $("cellEditModal").classList.add("hidden");if(multi)clearSelection();await loadData();
  showToast(multi?`${targets.length} assignments updated.`:"Daily assignment updated.");
 }catch(err){console.error(err);$("cellEditError").textContent="Unable to update the assignment. Check Firestore rules.";}
 finally{btn.disabled=false;}
}
// Write one assignment to many employee/date cells: dates already inside a saved schedule are
// overridden there; the rest go into one new "Daily assignment" schedule per employee.
async function applyAssignments(targets,assignment){
 // Each target is [employeeId, dateKey] or [employeeId, dateKey, ownAssignment].
 const updates=new Map(),creates=new Map(),valueFor=new Map(),undo={updates:[],creates:[]};
 targets.forEach(([empId,key,own])=>{
  const value=own||assignment;valueFor.set(`${empId}|${key}`,value);
  const sch=findScheduleFor(empId,key);
  if(sch){if(!updates.has(sch.id))updates.set(sch.id,{updatedAt:serverTimestamp()});updates.get(sch.id)["dateAssignments."+key]=value;
   const prev=sch.dateAssignments&&Object.prototype.hasOwnProperty.call(sch.dateAssignments,key)?JSON.parse(JSON.stringify(sch.dateAssignments[key])):undefined;
   undo.updates.push({id:sch.id,key,prev});}
  else{if(!creates.has(empId))creates.set(empId,[]);creates.get(empId).push(key);}
 });
 const ops=[];
 updates.forEach((data,id)=>ops.push(b=>b.update(doc(db,"schedules",id),data)));
 creates.forEach((keys,empId)=>{keys.sort();const ref=doc(collection(db,"schedules"));undo.creates.push({id:ref.id,keys:[...keys]});ops.push(b=>b.set(ref,{employeeId:empId,department:allEmployees.find(x=>x.id===empId)?.department||userProfile.department||"",startDate:keys[0],endDate:keys[keys.length-1],shiftName:"Daily assignment",days:{},dateAssignments:Object.fromEntries(keys.map(k=>[k,valueFor.get(`${empId}|${k}`)])),createdAt:serverTimestamp(),updatedAt:serverTimestamp()}))});
 for(let i=0;i<ops.length;i+=450){const batch=writeBatch(db);ops.slice(i,i+450).forEach(op=>op(batch));await batch.commit();}
 return undo;
}
// ---- Undo (Ctrl+Z) for cell edits, bulk edits and pastes ----
const undoStack=[];const UNDO_LIMIT=50;
function pushUndo(label,record,targets){undoStack.push({label,record,cells:targets.map(([e,d])=>`${e}|${d}`)});if(undoStack.length>UNDO_LIMIT)undoStack.shift();}
let undoing=false;
async function undoLast(){
 if(!canManage()||undoing)return;
 const last=undoStack.pop();if(!last){showToast("Nothing to undo.");return;}
 undoing=true;
 try{
  const byDoc=new Map();
  last.record.updates.forEach(({id,key,prev})=>{if(!byDoc.has(id))byDoc.set(id,{updatedAt:serverTimestamp()});byDoc.get(id)["dateAssignments."+key]=prev===undefined?deleteField():prev;});
  const ops=[];
  byDoc.forEach((data,id)=>ops.push(b=>b.update(doc(db,"schedules",id),data)));
  // Schedules the edit created are removed again. Only admins may delete schedules,
  // so for schedulers the new schedule is emptied instead.
  last.record.creates.forEach(({id,keys})=>ops.push(b=>isAdmin()?b.delete(doc(db,"schedules",id)):b.update(doc(db,"schedules",id),{...Object.fromEntries(keys.map(k=>["dateAssignments."+k,deleteField()])),updatedAt:serverTimestamp()})));
  for(let i=0;i<ops.length;i+=450){const batch=writeBatch(db);ops.slice(i,i+450).forEach(op=>op(batch));await batch.commit();}
  selectedCells.clear();last.cells.forEach(k=>selectedCells.add(k));
  await loadData();
  showToast(`Undone: ${last.label}${undoStack.length?` · ${undoStack.length} more to undo`:""}`);
 }catch(err){console.error(err);undoStack.push(last);showToast("Unable to undo. Check Firestore rules.");}
 finally{undoing=false;}
}
// ---- Ctrl/Cmd+click multi-selection of schedule cells ----
const selectedCells=new Set();
function refreshSelectionUI(){
 document.querySelectorAll("#sheetBody [data-cell-edit]").forEach(c=>{const k=`${c.dataset.employee}|${c.dataset.date}`;c.classList.toggle("cell-selected",selectedCells.has(k));c.classList.toggle("cell-copied",!!copiedMarks?.has(k))});
 const n=selectedCells.size;$("selectionBar").classList.toggle("hidden",!n);$("selectionCount").textContent=`${n} cell${n===1?"":"s"} selected`;
}
let selectionAnchor=null;
// ---- Copy / paste of schedule cells (Ctrl+C / Ctrl+V, or the right-click menu) ----
let cellClipboard=null,copiedMarks=null;
function gridIndex(){const ids=employees.map(e=>e.id),dates=dateRange().map(dateKey);return{ids,dates,row:id=>ids.indexOf(id),col:d=>dates.indexOf(d)}}
function assignmentAt(empId,key){const s=getShiftFor(empId,new Date(key+"T00:00:00"));if(!s)return{type:"off"};return s.type==="custom"?{enabled:true,type:"custom",label:s.label||"CUSTOM"}:{enabled:true,type:"regular",start:s.start,end:s.end,breakStart:s.breakStart||"12:00"}}
function assignmentText(a){return a.type==="off"?"DO":a.type==="custom"?a.label:shiftCode(a)}
function toPoints(keys){const g=gridIndex();return keys.map(k=>{const[e,d]=k.split("|");return{e,d,r:g.row(e),c:g.col(d)}}).filter(p=>p.r>=0&&p.c>=0)}
function currentTargetKeys(){if(selectedCells.size)return[...selectedCells];return selectionAnchor?[`${selectionAnchor.emp}|${selectionAnchor.date}`]:[]}
function copyCells(keys){
 const pts=toPoints(keys);if(!pts.length){showToast("Select cells to copy first.");return false;}
 const r0=Math.min(...pts.map(p=>p.r)),c0=Math.min(...pts.map(p=>p.c)),h=Math.max(...pts.map(p=>p.r))-r0+1,w=Math.max(...pts.map(p=>p.c))-c0+1;
 const cells=pts.map(p=>({dr:p.r-r0,dc:p.c-c0,a:assignmentAt(p.e,p.d)}));
 cellClipboard={cells};copiedMarks=new Set(pts.map(p=>`${p.e}|${p.d}`));refreshSelectionUI();
 // Also put the cell text on the system clipboard (tab-separated) so it can be pasted into Excel.
 const grid=Array.from({length:h},()=>Array(w).fill(""));cells.forEach(c=>{grid[c.dr][c.dc]=assignmentText(c.a)});
 navigator.clipboard?.writeText(grid.map(r=>r.join("\t")).join("\n")).catch(()=>{});
 showToast(`Copied ${cells.length} cell${cells.length===1?"":"s"}. Select where to paste and press Ctrl+V.`);return true;
}
async function pasteCells(keys){
 if(!canManage())return;
 if(!cellClipboard){showToast("Nothing copied yet. Select cells and press Ctrl+C.");return;}
 const pts=toPoints(keys);if(!pts.length){showToast("Click a cell to paste into first.");return;}
 const g=gridIndex();let targets,skipped=0;
 if(cellClipboard.cells.length===1&&pts.length>1){targets=pts.map(p=>[p.e,p.d,cellClipboard.cells[0].a]);}
 else{
  const r0=Math.min(...pts.map(p=>p.r)),c0=Math.min(...pts.map(p=>p.c));
  targets=[];cellClipboard.cells.forEach(c=>{const r=r0+c.dr,cc=c0+c.dc;if(r<g.ids.length&&cc<g.dates.length)targets.push([g.ids[r],g.dates[cc],c.a]);else skipped++;});
 }
 if(!targets.length){showToast("The copied cells don't fit there.");return;}
 try{
  const record=await applyAssignments(targets);
  pushUndo(`paste of ${targets.length} cell${targets.length===1?"":"s"}`,record,targets);
  selectedCells.clear();targets.forEach(([e,d])=>selectedCells.add(`${e}|${d}`));
  await loadData();
  showToast(`Pasted ${targets.length} cell${targets.length===1?"":"s"}${skipped?` (${skipped} went past the end of the sheet and were skipped)`:""}.`);
 }catch(err){console.error(err);showToast("Unable to paste. Check Firestore rules.");}
}
function clearCopied(){if(!copiedMarks)return false;copiedMarks=null;cellClipboard=null;refreshSelectionUI();return true}
function shortcutsAllowed(){
 if(!canManage()||!$("loginScreen").classList.contains("hidden"))return false;
 if(document.querySelector(".modal-backdrop:not(.hidden)"))return false;
 const a=document.activeElement;if(a&&a.matches("input,textarea,select,[contenteditable]"))return false;
 return true;
}

// Shift+click: select the rectangle of staff rows x dates between the anchor cell and this one.
function selectRange(cell,add){
 const key=`${cell.dataset.employee}|${cell.dataset.date}`;
 if(!selectionAnchor){toggleCellSelection(cell);return;}
 const ids=employees.map(e=>e.id),dates=dateRange().map(dateKey);
 const r1=ids.indexOf(selectionAnchor.emp),r2=ids.indexOf(cell.dataset.employee),c1=dates.indexOf(selectionAnchor.date),c2=dates.indexOf(cell.dataset.date);
 if(r1<0||c1<0){selectionAnchor=null;toggleCellSelection(cell);return;}
 if(!add)selectedCells.clear();
 for(let r=Math.min(r1,r2);r<=Math.max(r1,r2);r++)for(let c=Math.min(c1,c2);c<=Math.max(c1,c2);c++)selectedCells.add(`${ids[r]}|${dates[c]}`);
 refreshSelectionUI();
}
// Right-click menu on schedule cells
let cellMenuTarget=null;
function hideCellMenu(){$("cellMenu").classList.add("hidden");cellMenuTarget=null}
function showCellMenu(e,cell){
 const key=`${cell.dataset.employee}|${cell.dataset.date}`,inSel=selectedCells.has(key)&&selectedCells.size>1;
 cellMenuTarget=inSel?{multi:true}:{emp:cell.dataset.employee,date:cell.dataset.date};
 $("cellMenuEditLabel").textContent=inSel?`Edit ${selectedCells.size} selected cells`:"Edit this cell";
 $("cellMenuCancelLabel").textContent=selectedCells.size?"Cancel selection":"Cancel";
 $("cellMenuUndo").disabled=!undoStack.length;
 $("cellMenuCopyLabel").textContent=inSel?`Copy ${selectedCells.size} cells`:"Copy";
 $("cellMenuPaste").disabled=!cellClipboard;$("cellMenuPasteLabel").textContent=cellClipboard?(inSel&&cellClipboard.cells.length===1?`Paste into ${selectedCells.size} cells`:`Paste ${cellClipboard.cells.length} cell${cellClipboard.cells.length===1?"":"s"}`):"Paste";
 const m=$("cellMenu");m.classList.remove("hidden");
 const w=m.offsetWidth,h=m.offsetHeight;
 m.style.left=Math.max(8,Math.min(e.clientX,innerWidth-w-8))+"px";m.style.top=Math.max(8,Math.min(e.clientY,innerHeight-h-8))+"px";
 $("cellMenuEdit").focus();
}
function toggleCellSelection(cell){const k=`${cell.dataset.employee}|${cell.dataset.date}`;selectionAnchor={emp:cell.dataset.employee,date:cell.dataset.date};selectedCells.has(k)?selectedCells.delete(k):selectedCells.add(k);refreshSelectionUI()}
function clearSelection(){selectedCells.clear();refreshSelectionUI()}
function editSelection(){if(selectedCells.size===1){const[e,d]=[...selectedCells][0].split("|");openCellEditor(e,d);}else openMultiCellEditor();}
function openMultiCellEditor(){
 if(!canManage()||!selectedCells.size)return;
 const cells=[...selectedCells].map(k=>k.split("|"));
 const people=[...new Set(cells.map(c=>c[0]))],dates=cells.map(c=>c[1]).sort();
 const fmt=k=>new Date(k+"T00:00:00").toLocaleDateString("en-US",{month:"short",day:"numeric"});
 $("cellEditForm").dataset.multi="1";$("cellEditForm").dataset.scheduleId="";
 $("cellEditTitle").textContent=`${cells.length} day${cells.length===1?"":"s"} selected`;
 $("cellEditSubtitle").textContent=`${people.length===1?employeeName(people[0]):people.length+" employees"} · ${dates[0]===dates[dates.length-1]?fmt(dates[0]):fmt(dates[0])+" – "+fmt(dates[dates.length-1])}`;
 // Prefill only when every selected cell currently has the same assignment.
 const shifts=cells.map(([id,k])=>getShiftFor(id,new Date(k+"T00:00:00")));
 const sig=x=>!x?"off":x.type==="custom"?"c|"+x.label:"r|"+x.start+"|"+x.end;
 const same=shifts.every(x=>sig(x)===sig(shifts[0]))?shifts[0]:undefined;
 $("cellAssignmentType").value=same===undefined?"regular":!same?"off":same.type==="custom"?"custom":"regular";
 $("cellTimeIn").value=same?.start||"08:00";$("cellTimeOut").value=same?.end||"17:00";$("cellCustomName").value=same?.label||"";
 renderShiftRadios([...new Set(people.map(id=>(allEmployees.find(e=>e.id===id)?.department||"").trim()))]);
 $("cellEditError").textContent="";syncCellShiftRadio();updateCellEditorFields();$("cellEditModal").classList.remove("hidden");
}

// ---- Excel export (.xlsx) mirroring the on-screen sheet ----
const EXCELJS_URL="https://cdn.jsdelivr.net/npm/exceljs@4.4.0/dist/exceljs.min.js";
const XL_FILLS={"shift-blue":"5C9BD0","shift-orange":"F4B184","shift-yellow":"FFE49A","shift-green":"C5DFB8","shift-purple":"D4C5EF","shift-red":"E8B5B5","shift-teal":"9FD8D3","shift-pink":"F5B8D6","shift-lime":"D9EC9C","shift-sky":"B9D9F5","shift-sand":"E6D3B3","shift-mint":"BDEBD0","shift-peach":"F9CDB5"};
let excelJsPromise=null;
function loadExcelJs(){
 if(window.ExcelJS)return Promise.resolve(window.ExcelJS);
 excelJsPromise??=new Promise((resolve,reject)=>{const tag=document.createElement("script");tag.src=EXCELJS_URL;tag.onload=()=>window.ExcelJS?resolve(window.ExcelJS):reject(new Error("Excel library did not load."));tag.onerror=()=>{excelJsPromise=null;tag.remove();reject(new Error("Could not download the Excel library. Check your internet connection."))};document.head.append(tag)});
 return excelJsPromise;
}
async function exportExcel(){
 if(!currentUser){showToast("Sign in to export.");return;}
 const btn=$("exportExcelBtn");btn.disabled=true;btn.querySelector(".btn-label").textContent="Preparing…";
 try{
  const ExcelJS=await loadExcelJs();
  const dates=dateRange(),lastCol=dates.length+2;
  const wb=new ExcelJS.Workbook();wb.creator="LunaGoco Shift Scheduler";wb.created=new Date();
  const ws=wb.addWorksheet("Schedule",{views:[{state:"frozen",xSplit:1,ySplit:5}],pageSetup:{orientation:"landscape",fitToPage:true,fitToWidth:1,fitToHeight:0,paperSize:9,margins:{left:.3,right:.3,top:.4,bottom:.4,header:.2,footer:.2}}});
  const fill=hex=>({type:"pattern",pattern:"solid",fgColor:{argb:"FF"+hex}});
  const border={top:{style:"thin",color:{argb:"FF777777"}},left:{style:"thin",color:{argb:"FF777777"}},bottom:{style:"thin",color:{argb:"FF777777"}},right:{style:"thin",color:{argb:"FF777777"}}};
  const center={horizontal:"center",vertical:"middle",wrapText:true};
  const style=(cell,{bg,color="FF171717",bold=false,size=10}={})=>{cell.border=border;cell.alignment=center;cell.font={name:"Arial",size,bold,color:{argb:color}};if(bg)cell.fill=fill(bg)};
  // Title block
  const title=document.querySelector(".report-title h1")?.textContent.trim()||"SCHEDULE";
  ws.mergeCells(1,1,1,lastCol);ws.getCell(1,1).value="LunaGoco Medical Center Inc. — Calapan City, Oriental Mindoro, Philippines";ws.getCell(1,1).font={name:"Arial",size:10,color:{argb:"FF555555"}};
  ws.mergeCells(2,1,2,lastCol);ws.getCell(2,1).value=title;ws.getCell(2,1).font={name:"Arial",size:16,bold:true,color:{argb:"FF123E9A"}};
  ws.mergeCells(3,1,3,lastCol);ws.getCell(3,1).value=$("periodTitle").textContent;ws.getCell(3,1).font={name:"Arial",size:12,bold:true,color:{argb:"FF8A6500"}};ws.getCell(3,1).fill=fill("FFD500");
  // Header rows: weekday names, then day numbers
  const weekend=d=>d.getDay()===0||d.getDay()===6;
  const h1=ws.getRow(4),h2=ws.getRow(5);
  h1.getCell(1).value="STAFF";style(h1.getCell(1),{bg:"6040A4",color:"FFFFFFFF",bold:true});
  h2.getCell(1).value="";style(h2.getCell(1),{bg:"DDCFF8"});
  dates.forEach((d,i)=>{const a=h1.getCell(i+2),b=h2.getCell(i+2);a.value=d.toLocaleDateString("en-US",{weekday:"short"}).toUpperCase();style(a,{bg:weekend(d)?"A40000":"6040A4",color:"FFFFFFFF",bold:true,size:9});b.value=d.getDate();style(b,{bg:"DDCFF8",bold:true,size:12})});
  h1.getCell(lastCol).value="DO";style(h1.getCell(lastCol),{bg:"BBBBBB",color:"FFB00000",bold:true,size:12});style(h2.getCell(lastCol),{bg:"DDCFF8"});
  h1.height=24;h2.height=24;
  // Employee rows, same rules as the on-screen sheet
  let r=6;
  if(!employees.length){ws.mergeCells(r,1,r,lastCol);ws.getCell(r,1).value="No employees yet.";r++;}
  employees.forEach(emp=>{
   const row=ws.getRow(r++);let doCount=0;
   row.getCell(1).value=(emp.name||"").toUpperCase();style(row.getCell(1),{bg:"DDCFF8"});
   dates.forEach((d,i)=>{const c=row.getCell(i+2),shift=getShiftFor(emp.id,d);
    if(!shift){doCount++;c.value="DO";style(c,{bg:"FFF000",color:"FFF00000",bold:true,size:11});}
    else if(shift.type==="custom"){c.value=shift.label||"CUSTOM";style(c,{bg:XL_FILLS["shift-purple"],size:9});}
    else{c.value=shiftCode(shift);style(c,{bg:XL_FILLS[colorClass(shift)]||XL_FILLS["shift-purple"],size:9});c.note=`${formatTime(shift.start)} - ${formatTime(shift.end)}`;}
   });
   const cc=row.getCell(lastCol);cc.value=doCount;style(cc,{color:"FFB00000",bold:true,size:12});row.height=22;
  });
  // Legend
  r++;ws.getCell(r,1).value="LEGEND:";ws.getCell(r,1).font={name:"Arial",size:10,bold:true,color:{argb:"FF123E9A"}};r++;
  const seen=new Map();shiftTemplates.forEach(p=>{const k=`${p.start}|${p.end}`;if(!seen.has(k))seen.set(k,p)});
  const legend=[...[...seen.values()].map(p=>[XL_FILLS[colorClass(p)],`${p.label} (${shortTime(p.start)}-${shortTime(p.end)})`]),[XL_FILLS["shift-purple"],"Custom assignment (e.g. YAKAP)"],["FFF000","Day Off (DO)"]];
  legend.forEach(([bg,label])=>{const sw=ws.getCell(r,1);sw.fill=fill(bg);sw.border=border;const lc=ws.getCell(r,2);lc.value=label;lc.font={name:"Arial",size:9};ws.mergeCells(r,2,r,Math.min(lastCol,8));r++;});
  // Column widths
  ws.getColumn(1).width=Math.max(16,...employees.map(e=>(e.name||"").length+2));
  for(let c=2;c<lastCol;c++)ws.getColumn(c).width=7.5;ws.getColumn(lastCol).width=6;
  ws.pageSetup.printArea=`A1:${ws.getColumn(lastCol).letter}${r}`;
  const buf=await wb.xlsx.writeBuffer();
  const blob=new Blob([buf],{type:"application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"});
  const a=document.createElement("a");a.href=URL.createObjectURL(blob);a.download=`Schedule_${viewDepartment?viewDepartment.replace(/[^A-Za-z0-9]+/g,"-").replace(/^-|-$/g,"")+"_":""}${dateKey(periodStart)}_to_${dateKey(periodEnd)}.xlsx`;document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(a.href),1000);
  showToast("Excel file downloaded.");
 }catch(err){console.error(err);showToast(err?.message||"Unable to export to Excel.");}
 finally{btn.disabled=false;btn.querySelector(".btn-label").textContent="Export to Excel";}
}
function applyPeriod(){const a=$("periodStart").value,b=$("periodEnd").value;if(!a||!b||b<a){showToast("Please select a valid date range.");return}const start=new Date(`${a}T00:00:00`),end=new Date(`${b}T00:00:00`);const days=Math.round((end-start)/86400000)+1;if(days>31){showToast("Choose a date range of 31 days or fewer for printing.");return}periodStart=start;periodEnd=end;renderSheet()}
async function showCorrectEntryScreen(){
  try {
    const setupSnap=await getDoc(doc(db,"system","setup"));
    const needsSetup=!setupSnap.exists() || setupSnap.data()?.initialized!==true;
    $("setupForm").classList.toggle("hidden",!needsSetup);
    $("loginForm").classList.toggle("hidden",needsSetup);
    $("loginScreen").classList.remove("hidden");
    if(needsSetup) $("connectionText").textContent="Initial setup required";
  } catch(err) {
    console.error(err);
    $("setupForm").classList.add("hidden");
    $("loginForm").classList.remove("hidden");
    $("loginScreen").classList.remove("hidden");
    $("loginError").textContent="Unable to check first-time setup. Check the Firestore rules for system/setup.";
  }
}

async function createFirstAdmin(e){
  e.preventDefault();
  const name=$("setupName").value.trim(), email=$("setupEmail").value.trim();
  const password=$("setupPassword").value, confirmPassword=$("setupConfirmPassword").value;
  $("setupError").textContent="";
  if(!name){$("setupError").textContent="Enter the administrator's full name.";return;}
  if(password.length<8){$("setupError").textContent="Password must contain at least 8 characters.";return;}
  if(password!==confirmPassword){$("setupError").textContent="Passwords do not match.";return;}
  const button=$("setupBtn");button.disabled=true;button.textContent="Creating administrator…";
  let newUser=null;
  isBootstrapping=true;
  try{
    const credential=await createUserWithEmailAndPassword(auth,email,password);
    newUser=credential.user;
    const batch=writeBatch(db);
    batch.set(doc(db,"system","setup"),{initialized:true,ownerUid:newUser.uid,createdAt:serverTimestamp()});
    batch.set(doc(db,"users",newUser.uid),{name,email,role:"admin",createdAt:serverTimestamp()});
    await batch.commit();
    currentUser=newUser;userProfile={name,email,role:"admin"};
    $("setupForm").reset();$("loginScreen").classList.add("hidden");
    await loadData();showToast("First administrator created successfully.");
  }catch(err){
    console.error(err);
    if(newUser) await signOut(auth).catch(()=>{});
    const message=err?.code==="auth/email-already-in-use" ? "This email already has a Firebase Authentication account. Sign in instead or use another email." : err?.code==="permission-denied" ? "Setup was already claimed or Firestore rules are not updated. Refresh and sign in with the existing administrator." : (err?.message||"Unable to create the first administrator.");
    $("setupError").textContent=message;
    await showCorrectEntryScreen();
  }finally{isBootstrapping=false;button.disabled=false;button.textContent="Create administrator account";}
}

// Default cutoff periods: 11th-25th, or 26th-10th of the following month.
function defaultCutoffPeriod(today){
 const y=today.getFullYear(),m=today.getMonth(),d=today.getDate();
 if(d>=11&&d<=25)return{start:new Date(y,m,11),end:new Date(y,m,25)};
 if(d>=26)return{start:new Date(y,m,26),end:new Date(y,m+1,10)};
 return{start:new Date(y,m-1,26),end:new Date(y,m,10)};
}

function init(){
 ({start:periodStart,end:periodEnd}=defaultCutoffPeriod(new Date()));
 $("periodStart").value=dateKey(periodStart);$("periodEnd").value=dateKey(periodEnd);
 $("applyPeriod").addEventListener("click",applyPeriod);$("refreshSchedulesBtn").addEventListener("click",loadData);$("openSavedSchedulesBtn").addEventListener("click",()=>{$("savedSchedulesModal").classList.remove("hidden");renderSavedSchedules()});$("closeSavedSchedulesModal").addEventListener("click",()=>$("savedSchedulesModal").classList.add("hidden"));$("doneSavedSchedules").addEventListener("click",()=>$("savedSchedulesModal").classList.add("hidden"));$("savedSchedulesModal").addEventListener("click",e=>{if(e.target===$("savedSchedulesModal"))$("savedSchedulesModal").classList.add("hidden")});$("printBtn").addEventListener("click",()=>window.print());$("exportExcelBtn").addEventListener("click",exportExcel);$("sheetBody").addEventListener("click",e=>{const b=e.target.closest(".row-move-btn");if(b){if(!b.disabled)moveEmployee(b.dataset.id,Number(b.dataset.move));return;}const cell=e.target.closest("td.staff-name");if(!cell||Date.now()-suppressNameClick<400||!isAdmin())return;const id=cell.dataset.employeeId;if(id)openEditEmployee(id)});document.addEventListener("click",e=>{const cell=e.target.closest("[data-cell-edit]");if(!cell)return;if(e.shiftKey&&canManage()){e.preventDefault();selectRange(cell,e.ctrlKey||e.metaKey);return;}if((e.ctrlKey||e.metaKey)&&canManage()){e.preventDefault();toggleCellSelection(cell);return;}if(!canManage())return;selectedCells.clear();selectedCells.add(`${cell.dataset.employee}|${cell.dataset.date}`);selectionAnchor={emp:cell.dataset.employee,date:cell.dataset.date};refreshSelectionUI()});
 // Double-click opens the time editor for that cell.
 document.addEventListener("dblclick",e=>{const cell=e.target.closest("[data-cell-edit]");if(!cell||e.ctrlKey||e.metaKey||e.shiftKey)return;getSelection()?.removeAllRanges();selectedCells.clear();selectedCells.add(`${cell.dataset.employee}|${cell.dataset.date}`);selectionAnchor={emp:cell.dataset.employee,date:cell.dataset.date};refreshSelectionUI();openCellEditor(cell.dataset.employee,cell.dataset.date)});
 // Stop Shift+click from highlighting page text.
 $("sheetBody").addEventListener("mousedown",e=>{if(e.shiftKey&&e.target.closest("[data-cell-edit]"))e.preventDefault()});
 $("sheetBody").addEventListener("contextmenu",e=>{const cell=e.target.closest("[data-cell-edit]");if(!cell||!canManage())return;e.preventDefault();showCellMenu(e,cell)});
 $("cellMenuEdit").addEventListener("click",()=>{const t=cellMenuTarget;hideCellMenu();if(!t)return;if(t.multi)openMultiCellEditor();else{if(selectedCells.size)clearSelection();selectionAnchor={emp:t.emp,date:t.date};openCellEditor(t.emp,t.date)}});
 $("cellMenuCancel").addEventListener("click",()=>{hideCellMenu();clearSelection()});$("cellMenuUndo").addEventListener("click",()=>{hideCellMenu();undoLast()});
 const menuKeys=t=>t.multi?[...selectedCells]:[`${t.emp}|${t.date}`];
 $("cellMenuCopy").addEventListener("click",()=>{const t=cellMenuTarget;hideCellMenu();if(t)copyCells(menuKeys(t))});
 $("cellMenuPaste").addEventListener("click",()=>{const t=cellMenuTarget;hideCellMenu();if(!t)return;if(!t.multi){selectedCells.clear();selectionAnchor={emp:t.emp,date:t.date};}pasteCells(menuKeys(t))});
 document.addEventListener("mousedown",e=>{if(!$("cellMenu").classList.contains("hidden")&&!e.target.closest("#cellMenu"))hideCellMenu()});
 window.addEventListener("scroll",hideCellMenu,true);window.addEventListener("resize",hideCellMenu);$("editSelectionBtn").addEventListener("click",editSelection);$("clearSelectionBtn").addEventListener("click",clearSelection);document.addEventListener("keydown",e=>{
  if((e.ctrlKey||e.metaKey)&&!e.altKey&&!e.shiftKey&&e.key.toLowerCase()==="z"&&shortcutsAllowed()){e.preventDefault();hideCellMenu();undoLast();return;}
  if(e.key==="Enter"&&!e.ctrlKey&&!e.metaKey&&!e.altKey&&selectedCells.size&&shortcutsAllowed()&&$("cellMenu").classList.contains("hidden")&&!document.activeElement?.closest("button,a")){e.preventDefault();editSelection();return;}
  if((e.ctrlKey||e.metaKey)&&!e.altKey&&["c","v"].includes(e.key.toLowerCase())&&shortcutsAllowed()){
   if(e.key.toLowerCase()==="c"){const keys=currentTargetKeys();if(!keys.length||(!selectedCells.size&&getSelection().toString()))return;e.preventDefault();copyCells(keys);}
   else{if(!cellClipboard)return;e.preventDefault();hideCellMenu();pasteCells(currentTargetKeys());}
   return;
  }
  if(e.key!=="Escape")return;if(!$("cellMenu").classList.contains("hidden")){hideCellMenu();return;}if(selectedCells.size&&$("cellEditModal").classList.contains("hidden")){clearSelection();return;}if($("cellEditModal").classList.contains("hidden"))clearCopied()});$("cellAssignmentType").addEventListener("change",()=>{updateCellEditorFields();syncCellShiftRadio()});$("cellShiftOptions").addEventListener("change",e=>{if(e.target.name==="cellShiftPreset")applyCellShiftRadio(e)});["cellTimeIn","cellTimeOut"].forEach(id=>$(id).addEventListener("input",syncCellShiftRadio));$("cellEditForm").addEventListener("submit",saveCellAssignment);["closeCellEdit","cancelCellEdit"].forEach(id=>$(id).addEventListener("click",()=>$("cellEditModal").classList.add("hidden")));$("cellEditModal").addEventListener("click",e=>{if(e.target===$("cellEditModal"))$("cellEditModal").classList.add("hidden")});
 $("openScheduleBtn").addEventListener("click",()=>openModal());$("closeModal").addEventListener("click",()=>$("scheduleModal").classList.add("hidden"));
 $("cancelModal").addEventListener("click",()=>$("scheduleModal").classList.add("hidden"));
 $("scheduleModal").addEventListener("click",e=>{if(e.target===$("scheduleModal"))$("scheduleModal").classList.add("hidden")});$("scheduleForm").addEventListener("submit",saveSchedule);
 $("openEmployeeBtn").addEventListener("click",()=>{$("employeeForm").reset();$("employeeError").textContent="";fillDepartmentSelect($("newEmployeeDepartment"),viewDepartment);openSimple("employeeModal")});
 $("openDepartmentsBtn").addEventListener("click",()=>{$("departmentError").textContent="";renderDepartmentList();openSimple("departmentsModal");$("newDepartmentName").focus()});["closeDepartmentsModal","doneDepartments"].forEach(id=>$(id).addEventListener("click",()=>closeSimple("departmentsModal")));$("departmentsModal").addEventListener("click",e=>{if(e.target===$("departmentsModal"))closeSimple("departmentsModal")});$("departmentForm").addEventListener("submit",addDepartment);$("departmentView").addEventListener("change",e=>setDepartmentView(e.target.value));
 $("openUserBtn").addEventListener("click",()=>{$("userForm").reset();$("userError").textContent="";populateUserEmployeeOptions();fillDepartmentSelect($("newUserDepartment"),viewDepartment);toggleEmployeeLink();openSimple("userModal")});
 $("openManageUsersBtn").addEventListener("click",openManageUsers);$("editEmployeeForm").addEventListener("submit",saveEmployeeEdit);$("editEmployeeName").addEventListener("input",()=>{$("editEmployeeError").textContent=""});$("editEmployeeDepartment").addEventListener("change",()=>{$("editEmployeeError").textContent="";toggleEmployeeDeptNote()});["closeEditEmployeeModal","cancelEditEmployeeModal"].forEach(id=>$(id).addEventListener("click",()=>closeSimple("editEmployeeModal")));$("editEmployeeModal").addEventListener("click",e=>{if(e.target===$("editEmployeeModal"))closeSimple("editEmployeeModal")});$("editUserRole").addEventListener("change",toggleEditUserFields);$("editUserForm").addEventListener("submit",saveUserAccess);["closeEditUserModal","cancelEditUserModal"].forEach(id=>$(id).addEventListener("click",()=>closeSimple("editUserModal")));$("editUserModal").addEventListener("click",e=>{if(e.target===$("editUserModal"))closeSimple("editUserModal")});["closeManageUsersModal","doneManageUsers"].forEach(id=>$(id).addEventListener("click",()=>closeSimple("manageUsersModal")));$("manageUsersModal").addEventListener("click",e=>{if(e.target===$("manageUsersModal"))closeSimple("manageUsersModal")});
 $("closeUserModal").addEventListener("click",()=>closeSimple("userModal"));$("cancelUserModal").addEventListener("click",()=>closeSimple("userModal"));$("newUserRole").addEventListener("change",toggleEmployeeLink);$("userForm").addEventListener("submit",addDepartmentUser);
 $("openManageEmployeesBtn").addEventListener("click",()=>{$("manageEmployeesError").textContent="";renderEmployeeList();openSimple("manageEmployeesModal")});["closeManageEmployeesModal","doneManageEmployees"].forEach(id=>$(id).addEventListener("click",()=>closeSimple("manageEmployeesModal")));$("manageEmployeesModal").addEventListener("click",e=>{if(e.target===$("manageEmployeesModal"))closeSimple("manageEmployeesModal")});
 $("closeEmployeeModal").addEventListener("click",()=>closeSimple("employeeModal"));$("cancelEmployeeModal").addEventListener("click",()=>closeSimple("employeeModal"));$("employeeForm").addEventListener("submit",addEmployee);
 const showPreset=()=>{$("presetForm").reset();$("presetError").textContent="";const pd=$("presetDepartment");if(isAdmin()){pd.disabled=false;fillDepartmentSelect(pd,viewDepartment,{allowEmpty:true});pd.querySelector('option[value=""]').textContent="All departments";}else{const d=ownDepartment();pd.innerHTML=`<option value="${safeText(d)}">${safeText(d||"No department")}</option>`;pd.disabled=true;}renderPresetList();openSimple("presetModal")};
 $("openPresetBtn").addEventListener("click",showPreset);$("modalAddPresetBtn").addEventListener("click",showPreset);$("closePresetModal").addEventListener("click",()=>closeSimple("presetModal"));$("cancelPresetModal").addEventListener("click",()=>closeSimple("presetModal"));$("presetForm").addEventListener("submit",addPreset);$("shiftPresetSelect").addEventListener("change",applyPreset);
 $("loginForm").addEventListener("submit",async e=>{e.preventDefault();$("loginError").textContent="";$("loginBtn").disabled=true;try{await signInWithEmailAndPassword(auth,$("loginEmail").value.trim(),$("loginPassword").value)}catch(err){console.error(err);$("loginError").textContent="Sign-in failed. Check your email, password, and Firebase Authentication settings."}finally{$("loginBtn").disabled=false}});
 $("setupForm").addEventListener("submit",createFirstAdmin);
 $("logoutBtn").addEventListener("click",()=>signOut(auth));
}
init();initRowDrag();document.fonts?.ready.then(fitStaffColumn);
try{
 if(firebaseConfig.apiKey==="YOUR_API_KEY"||firebaseConfig.projectId==="YOUR_PROJECT_ID") throw new Error("Add your Firebase configuration in js/firebase-config.js.");
 const app=initializeApp(firebaseConfig);db=getFirestore(app);auth=getAuth(app);
 onAuthStateChanged(auth,async user=>{
   if(isBootstrapping) return;
   currentUser=user;userProfile=null;
   if(!user){undoStack.length=0;$("userRole").textContent="";$("connectionText").textContent="Sign in required";$("connectionText").classList.remove("online");employees=[];allEmployees=[];departments=[];schedules=[];renderSheet();await showCorrectEntryScreen();return;}
   try{
     const profileSnap=await getDoc(doc(db,"users",user.uid));
     if(!profileSnap.exists()) { await signOut(auth);await showCorrectEntryScreen();$("loginError").textContent="This account has no assigned role. Ask the administrator to create your user profile.";return; }
     userProfile=profileSnap.data();
     if(!["admin","scheduler","employee"].includes(userProfile.role)) throw new Error("Invalid account role. Contact your administrator.");
     if(userProfile.role==="employee"&&!userProfile.employeeId) throw new Error("Employee account is not linked to an employee record.");
     $("loginScreen").classList.add("hidden");await loadData();
   }catch(err){console.error(err);$("loginScreen").classList.remove("hidden");$("loginError").textContent=err.message||"Unable to load your user profile.";await signOut(auth).catch(()=>{});}
 });
}catch(err){console.error(err);$("loginScreen").classList.remove("hidden");$("loginError").textContent=err.message;$("connectionText").textContent="Firebase setup required";$("sheetBody").innerHTML=`<tr><td colspan="18" class="loading">${safeText(err.message)}</td></tr>`;}
