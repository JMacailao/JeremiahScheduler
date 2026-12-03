# Luna Goco Employee Schedule Maker

Printable staff-by-date schedule matrix built with HTML, CSS, JavaScript, Firebase Authentication, and Cloud Firestore.

## 1. Firebase setup

1. Create a Firebase project at https://console.firebase.google.com.
2. Register a Web App and copy its Firebase configuration into `js/firebase-config.js`.
3. Enable **Authentication → Sign-in method → Email/Password**.
4. Create a **Cloud Firestore** database.
5. Publish the complete rules from `firestore.rules` in **Firestore Database → Rules** before opening the application.
6. Run this folder with VS Code Live Server. Do not open `index.html` directly using `file://`.

## 2. First-time administrator setup (fresh database)

When the app opens and the Firestore document `system/setup` does not exist, it displays a one-time setup form. The first user enters:

- Administrator full name
- Email address (used as the login username)
- Password (minimum 8 characters)
- Confirm password

The app creates the Firebase Authentication account, then uses one atomic Firestore batch to create:

- `system/setup` with `initialized: true` and the first administrator's UID
- `users/{AUTH_UID}` with `name`, `email`, and `role: "admin"`

The Firestore rules permit this first-admin claim only once. The setup marker cannot be edited or deleted from the client. Once it exists, the app shows the regular sign-in screen instead of first-time setup.

**Important:** Publish the included Firestore rules before first-time setup. If the Authentication account is created but the Firestore batch is denied because rules were not published, remove that incomplete account from Firebase Authentication → Users before retrying with the same email.

## 3. Admin: add employees and department users

After signing in as the administrator:

1. Select **Add employee** and enter the employee name, position, and department. Department names should be consistent (for example, use `IT Department` for every IT employee).
2. Select **Manage employees** to view or delete employees. Deleting an employee permanently removes the employee record, all of that employee's saved schedules, and any `users` profile linked to them by `employeeId`. The linked Firebase Authentication account is not deleted (that requires the Firebase Console or Admin SDK); without a profile it can no longer sign in to the scheduler.
3. Select **Manage users** to view or delete user accounts. Deleting a user removes their `users` profile, so they can no longer use the scheduler. You cannot delete your own account. The Firebase Authentication sign-in is not deleted from the browser; remove it in Firebase Console → Authentication → Users (otherwise that email cannot be reused for a new user).
4. Select **Add user** to create a login account for a staff member.
5. Enter the user's name, email, temporary password (at least 8 characters), and department.
6. Choose an access role:
   - **Department scheduler**: can create and edit schedules only for employees in the assigned department.
   - **Employee**: view-only access to the linked employee's own schedule. Select the matching employee record when creating the account.

The app creates the Firebase Authentication account using a separate Firebase Auth instance so the administrator remains signed in. The matching `users/{AUTH_UID}` profile is then saved in Firestore. Enable **Authentication → Sign-in method → Email/Password**.

### Department scheduler permissions

A department scheduler sees only employees and saved schedules whose `department` matches their assigned user profile. Schedule records created by the department scheduler automatically store that department. Firestore rules also enforce this boundary; filtering in the page is not the only protection.

### Employee account

An employee profile includes `role: "employee"` and the `employeeId` of the matching employee document. Employees can sign in and view only their linked employee row and schedule documents.

### Departments and the department view

Select **Departments** to add or delete departments. A department can only be deleted when no employees belong to it. Departments already used by employees appear automatically.

Use the **Department** menu in the toolbar (administrators only) to switch the schedule between **All departments** and a single department. The page title, printouts, saved schedule list and Excel exports follow the selected department, and the browser remembers the last choice. Department schedulers always see only their own department.

The Add employee, Add user and Edit access forms choose the department from this list, so names stay consistent.

**Requires the latest `firestore.rules`** (the `departments` collection). Until they are published, the app still works and lists departments already used by employees, but new departments cannot be saved.

## 5. Firestore collections

- `system/setup`: one-time initialization marker and first admin UID.
- `users`: Authentication UID as document ID; stores `name`, `email`, `role`, `department`, and for employees `employeeId`.
- `employees`: employee `name`, `position`, `department`, and `active` fields.
- `schedules`: `employeeId`, `department`, `startDate`, `endDate`, `shiftName`, `days`, and `notes`. Saved schedules appear in the Saved schedules panel and can be reopened/edited. Saving clears the editor for the next entry.
- A day can be a regular timed shift or a custom assignment such as `YAKAP`; custom assignments do not require time-in/time-out.
- `shiftTemplates`: reusable shift `label`, `start`, and `end` values, with an optional `department`. Administrators manage all shift options; department schedulers can add and delete options for their own department.
- `departments`: department `name`. Administrators add and delete these; any signed-in user can read them.

## 6. Schedule sheet

Set a date range of up to 31 days, add employees, create reusable shifts (6 AM–2 PM, 8 AM–4 PM, 9 AM–5 PM, 2 PM–10 PM), assign weekly working days, use custom no-time assignments such as YAKAP, reopen/edit saved schedules, and print/save the roster as PDF in landscape mode. Unselected days display as `DO`.

## Security notes

- Do not use open/test-mode Firestore rules in production.
- The first administrator setup is a one-time client bootstrap guarded by atomic Firestore writes and the immutable `system/setup` marker.
- Keep Firebase Authentication Email/Password enabled and configure authorized domains in Firebase Authentication settings.
- Employees should be linked to the correct employee document ID. A wrong link could expose the wrong employee's schedule to that account.
- The rules prevent employees from listing the entire employee or schedule collections. Their schedule query must filter by their linked `employeeId`.
- The current schedule editor repeats selected weekdays across the chosen date range. Overnight shifts and one-off date exceptions are not supported.


## 7. Updates in this package

- Saved schedules are listed on the main page for administrators and schedulers.
- Use **Open / Edit** to load a saved schedule into the editor. Saving an edit updates the existing record rather than creating a duplicate.
- After a successful save, the editor closes and clears so the next schedule can be entered. Previously saved records remain in Firestore.
- Each enabled weekday can use **Regular shift** (requires time-in/time-out) or **Custom / no time**. Enter a label such as `YAKAP`; the printed matrix displays that label with a purple legend swatch.
- Custom assignments are stored inside the same `days` map as regular shift entries, with `type: "custom"` and `label`.
