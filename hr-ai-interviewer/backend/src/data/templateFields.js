// What every placeholder in every template IS, in one place: the label HR sees, what to type,
// whether it may be left blank, what format it must be in, and which fields must make sense
// against each other. Field KEYS are the exact "[Bracket]" text in each .docx and never change
// here - these tables only describe how the form collects them.
//
// Read alongside the template itself. Each block was reviewed against the sentence the
// placeholder sits in, so a hint says what the letter will actually read.

// ------------------------------------------------------------------ labels
// The bracket text is sometimes not a usable label: "[Date]" says nothing about which date,
// "[DD Month YYYY]" is a format note, "[Monthly / Other]" is a choice list, "[Time]" is a range.
export const FIELD_LABELS = {
  "appointment-letter": {
    Date: "Letter Date",
    Total: "Total Compliances",
  },
  "confirmation-letter": {
    Date: "Letter Date",
  },
  "internship-joining-letter": {
    "DD Month YYYY": "Letter Date",
    "Name & Designation": "Reporting Manager (Name & Designation)",
    Days: "Working Days",
    Time: "Working Hours",
    Amount: "Stipend (per month)",
    "Monthly / Other": "Payment Cycle",
  },
  "internship-experience-letter": {
    "DD Month YYYY": "Letter Date",
    "Reporting Manager – Designation": "Reporting Manager (Name & Designation)",
    "area / project": "Area / Project",
  },
};

// ------------------------------------------------------------- input kinds
// Overrides the form's label-based guess where it would be wrong. "text" = free text,
// "time" = one clock picker, "email" / "phone" = their native inputs plus a format check.
export const FIELD_KINDS = {
  "job-description": { "Salary Range": "text", "Working Days and Hours": "text" },
  "offer-letter": { "Offer Validity Time": "time" },
  "internship-joining-letter": { "Email ID": "email", "Contact Number": "phone" },
};

// Checked in the form and again by the server. Applied only when the field is not blank -
// whether it may be blank is REQUIRED_FIELDS' job.
export const FIELD_FORMATS = {
  "internship-joining-letter": {
    "Email ID": { pattern: "^[^\\s@]+@[^\\s@]+\\.[^\\s@]{2,}$", message: "Email ID must be a valid email address" },
    // 10 digits for an Indian mobile, up to 13 with a +91 / 0 prefix; spaces and dashes allowed.
    "Contact Number": {
      pattern: "^(?=(?:\\D*\\d){10,13}\\D*$)\\+?[\\d\\s()-]+$",
      message: "Contact Number must be a phone number of 10 to 13 digits",
    },
  },
};

// ----------------------------------------------------------------- hints
// Greyed example text in an empty box. Says what the LETTER will read, not what the field is.
export const FIELD_HINTS = {
  "job-description": {
    "Job Title": "e.g. Senior Sales Executive",
    Department: "e.g. Sales",
    Location: "e.g. Ghitorni, New Delhi",
    "Reports To": "e.g. Regional Sales Manager",
    "Salary Range": "e.g. ₹25,000 – ₹35,000 per month + incentives",
    "Job Brief": "Two or three sentences: what the role is and why it matters to the business.",
    "Key Responsibilities": "One responsibility per line. Bullets are added for you.",
    "Skills Required": "One requirement per line. Bullets are added for you.",
  },
  "offer-letter": {
    "Employee Name": "Full name, e.g. Sakshi Goyal",
    Position: "e.g. Customer Relationship Executive",
    Location: "e.g. Ghitorni, New Delhi",
    "Probation Period": "e.g. 6 Months  (reads “6 Months from Date of Commencement”)",
    "Annual CTC": "Yearly CTC in rupees, e.g. 360000",
  },
  "appointment-letter": {
    "Employee Name": "Full name, e.g. Sakshi Goyal",
    Designation: "e.g. Customer Relationship Executive",
    "Annual CTC": "Yearly CTC in rupees  (reads “salary of INR … per annum”)",
    Location: "e.g. Ghitorni, New Delhi",
  },
  "confirmation-letter": {
    "Employee Name": "Full name, e.g. Sakshi Goyal",
    Designation: "The position being confirmed, e.g. Sales Executive",
  },
  "experience-letter": {
    "Employee Name": "Full name, e.g. Sakshi Goyal",
    "Employee Code": "e.g. LN0123",
    Designation: "Last designation held",
    Department: "e.g. Sales",
    "Responsibility 1 – factual, role-based": "e.g. Handled walk-in customers and showroom sales",
    "Responsibility 2 – factual, role-based": "Optional - leave blank and the bullet is left out",
    "Responsibility 3 – factual, role-based": "Optional - leave blank and the bullet is left out",
    "Responsibility 4 – factual, role-based": "Optional - leave blank and the bullet is left out",
  },
  "increment-letter": {
    "Employee Name": "Full name, e.g. Sakshi Goyal",
    "Employee Code": "e.g. LN0123",
    Designation: "Current designation",
    Location: "e.g. Ghitorni, New Delhi",
    Department: "e.g. Sales",
    "Existing Annual CTC": "Yearly CTC before the increment",
    "New Annual CTC": "Yearly CTC after the increment",
  },
  "internship-joining-letter": {
    "Intern Full Name": "e.g. Riya Sharma",
    Address: "House / street, city, PIN",
    "Email ID": "e.g. riya.sharma@gmail.com",
    "Contact Number": "e.g. 98765 43210",
    Designation: "e.g. Marketing Intern",
    Department: "e.g. Marketing",
    "Name & Designation": "e.g. Anju Bali, Marketing Manager",
    Location: "e.g. Ghitorni, New Delhi",
    Days: "e.g. Monday to Saturday",
    Amount: "Monthly stipend in rupees, e.g. 10000",
    "Authorised Signatory Name": "Who signs for the company",
    "Signatory Designation": "e.g. HR Manager",
  },
  "internship-experience-letter": {
    "Intern Full Name": "e.g. Riya Sharma",
    "Intern Designation": "e.g. Marketing Intern",
    Department: "e.g. Marketing",
    "Reporting Manager – Designation": "e.g. Anju Bali, Marketing Manager",
    "Work Location": "e.g. Ghitorni, New Delhi",
    "area / project": "Reads “projects relating to …”, e.g. social media marketing",
  },
};

// --------------------------------------------------------------- required
// Without these the letter is wrong or meaningless (a blank name, a blank joining date, a
// salary table with no Basic). Everything else either has a default or is genuinely optional.
export const REQUIRED_FIELDS = {
  "job-description": ["Job Title", "Department", "Location", "Job Brief", "Key Responsibilities", "Skills Required"],
  "offer-letter": [
    "Offer Date", "Employee Name", "Position", "Location", "Date of Commencement", "Probation Period",
    "Annual CTC", "Offer Validity Date", "Offer Validity Time",
    "Basic - Monthly", "Basic - Annual", "Gross - Monthly", "Gross - Annual",
    "Take Home - Monthly", "Take Home - Annual", "Total CTC - Monthly", "Total CTC - Annual",
  ],
  "appointment-letter": [
    "Date", "Employee Name", "Designation", "Date of Joining", "Annual CTC", "Office Hours", "Location",
    "Basic", "Annual Basic", "Gross", "Annual Gross", "Net Payable", "Annual Net Payable",
    "Total CTC", "Annual Total CTC",
  ],
  "confirmation-letter": [
    "Date", "Employee Name", "Probation Start Date", "Probation End Date", "Designation", "Confirmation Date",
  ],
  "experience-letter": [
    "Letter Date", "Employee Name", "Designation", "Department", "Date of Joining", "Last Working Date",
    "Responsibility 1 – factual, role-based",
  ],
  "increment-letter": [
    "Letter Date", "Employee Name", "Designation", "Location", "Effective Date", "Existing Annual CTC",
    "New Annual CTC", "Department", "Date of Joining",
    "Existing Basic", "New Basic", "Annual Basic", "Existing Total Gross", "New Total Gross", "Annual Total Gross",
    "Existing Take Home", "New Take Home", "Annual Take Home",
    "Existing Total CTC", "New Total CTC", "Annual Total CTC",
  ],
  "internship-joining-letter": [
    "DD Month YYYY", "Intern Full Name", "Address", "Email ID", "Contact Number", "Designation", "Start Date",
    "End Date", "Department", "Name & Designation", "Location", "Days", "Time", "Amount",
    "Authorised Signatory Name", "Signatory Designation",
  ],
  "internship-experience-letter": [
    "DD Month YYYY", "Intern Full Name", "Intern Designation", "Department", "Reporting Manager – Designation",
    "Start Date", "End Date", "Work Location", "area / project",
  ],
};

// --------------------------------------------------- fields that must agree
// "after": `later` must come after `earlier` (orEqual allows the same day).
// "greater": `larger` must be a bigger rupee amount than `smaller`.
export const FIELD_RULES = {
  "offer-letter": [
    { type: "after", earlier: "Offer Date", later: "Date of Commencement", orEqual: true,
      message: "Date of Commencement cannot be before the Offer Date" },
    { type: "after", earlier: "Offer Date", later: "Offer Validity Date", orEqual: true,
      message: "Offer Validity Date cannot be before the Offer Date" },
  ],
  "confirmation-letter": [
    { type: "after", earlier: "Probation Start Date", later: "Probation End Date",
      message: "Probation End Date must be after the Probation Start Date" },
    { type: "after", earlier: "Probation Start Date", later: "Confirmation Date",
      message: "Confirmation Date must be after the Probation Start Date" },
  ],
  "experience-letter": [
    { type: "after", earlier: "Date of Joining", later: "Last Working Date",
      message: "Last Working Date must be after the Date of Joining" },
  ],
  "increment-letter": [
    { type: "after", earlier: "Date of Joining", later: "Effective Date",
      message: "Effective Date must be after the Date of Joining" },
    { type: "greater", smaller: "Existing Annual CTC", larger: "New Annual CTC",
      message: "New Annual CTC must be higher than the Existing Annual CTC - this is an increment letter" },
  ],
  "internship-joining-letter": [
    { type: "after", earlier: "Start Date", later: "End Date", message: "End Date must be after the Start Date" },
  ],
  "internship-experience-letter": [
    { type: "after", earlier: "Start Date", later: "End Date", message: "End Date must be after the Start Date" },
  ],
};

// ------------------------------------------------------- extra defaults
// The Increment Letter's break-up showed "–" in these 21 cells before they became fillable
// (checked cell by cell against HR's original file). Left blank, they now print "–" again
// instead of an empty cell.
const INCREMENT_DASH_ROWS = [
  "Existing Conveyance",
  "New Special Allowances", "Annual Special Allowances",
  ...["Medical Allowance", "Bonus", "Employee ESIC", "Employee LWF", "Company ESIC", "Company LWF"]
    .flatMap((row) => [`Existing ${row}`, `New ${row}`, `Annual ${row}`]),
];
export const EXTRA_DEFAULTS = {
  "increment-letter": Object.fromEntries(INCREMENT_DASH_ROWS.map((k) => [k, "–"])),
  "internship-joining-letter": { "Monthly / Other": "Monthly" },
};

// Templates whose bullets are a literal "•" typed before the placeholder: an optional bullet
// left blank would otherwise print as a lone "•" line, so those paragraphs are removed.
export const PRUNE_EMPTY_BULLETS = new Set(["experience-letter"]);

// ------------------------------------------------------------ validation
// "15-Sep-2026" (how the form sends dates) -> comparable number; null when unparseable.
const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
function dateValue(text) {
  const m = /^(\d{1,2})-([A-Za-z]{3})-(\d{4})$/.exec(String(text || "").trim());
  if (!m) return null;
  const month = MONTHS.indexOf(m[2].toLowerCase());
  return month < 0 ? null : Number(m[3]) * 10000 + (month + 1) * 100 + Number(m[1]);
}
const amountValue = (text) => {
  const digits = String(text || "").replace(/[^\d]/g, "");
  return digits ? Number(digits) : null;
};

// Every problem with a set of values, as human-readable messages. Empty array = fine.
export function validateTemplateValues(templateId, values, fields) {
  const problems = [];
  const labelOf = (key) => fields.find((f) => f.key === key)?.label || key;
  const filled = (key) => String(values?.[key] ?? "").trim();

  const missing = (REQUIRED_FIELDS[templateId] || []).filter((key) => !filled(key));
  if (missing.length) problems.push(`Please fill in: ${missing.map(labelOf).join(", ")}`);

  for (const [key, { pattern, message }] of Object.entries(FIELD_FORMATS[templateId] || {})) {
    if (filled(key) && !new RegExp(pattern).test(filled(key))) problems.push(message);
  }

  for (const rule of FIELD_RULES[templateId] || []) {
    if (rule.type === "after") {
      const a = dateValue(values?.[rule.earlier]);
      const b = dateValue(values?.[rule.later]);
      if (a !== null && b !== null && (rule.orEqual ? b < a : b <= a)) problems.push(rule.message);
    } else if (rule.type === "greater") {
      const a = amountValue(values?.[rule.smaller]);
      const b = amountValue(values?.[rule.larger]);
      if (a !== null && b !== null && b <= a) problems.push(rule.message);
    }
  }
  return { problems, missing };
}
