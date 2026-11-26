// The appraisal forms exactly as HR's existing Excel workbook defines them (the "Form A" /
// "Form B" sheets of updated_Dummy_KRA_and_Self-Appraisal_Form.xlsx). Weightages are the Excel's
// own and each section totals 100 — a point's weightage IS its maximum score, so a point worth 20
// is scored 0-20 and the section total lands on 100 without anyone doing arithmetic. That's the
// whole reason this lives in code rather than in the spreadsheet: in the Excel every cell was a
// free 1-100 dropdown, so people routinely typed a 60 into a row worth 10 and the totals stopped
// meaning anything.
//
// To change the wording or weightages: edit here, redeploy. Appraisals already submitted keep the
// definition they were filled against (see appraisalStore's stored `sections`), so changing this
// never silently rescores an appraisal somebody already signed off.

export const FORM_A = {
  id: "formA",
  title: "Employee Self Appraisal",
  points: [
    {
      id: "adaptability",
      title: "Adaptability",
      weightage: 10,
      description:
        "How easily you get adjusted to the changed environment, priorities & activities. Your adjustment towards your attitude to meet new deadlines and when your suggestions are turned down.",
    },
    {
      id: "team-coordination",
      title: "Team Coordination",
      weightage: 10,
      description:
        "How well you are coordinating with the team and supporting team members in daily tasks as per the requirement of your role; how you support your team members in managing their absence during leaves.",
    },
    {
      id: "colleague-relations",
      title: "Colleague Relations",
      weightage: 20,
      description:
        "Efforts to create and maintain positive and constructive relations with internal employees. It involves loyalty and your engagement towards your work.",
    },
    {
      id: "learning-development",
      title: "Learning & Development",
      weightage: 20,
      description:
        "Any learning made in specific knowledge or skills to improve job performance, working on communication and listening skills, your behaviour towards external stakeholders, and any measures taken for personal development.",
    },
    {
      id: "initiatives",
      title: "Initiatives & Contribution towards Organization Annual Goals",
      weightage: 40,
      description:
        "Measure of the things you have initiated independently, performing work with less / no supervision, and any value addition to achieve the organizational annual target.",
    },
  ],
};

export const FORM_B = {
  id: "formB",
  title: "Team Leader Self Appraisal",
  points: [
    {
      id: "key-accomplishments",
      title: "Key Accomplishments",
      weightage: 20,
      description:
        "Please highlight any 3 key professional achievements which demonstrate your success in the last year.",
    },
    {
      id: "workplace-contribution",
      title: "Workplace Contribution",
      weightage: 10,
      description: "How would you describe your contribution to making Little Nap a best place to work?",
    },
    {
      id: "self-improvement",
      title: "Self-Improvement",
      weightage: 20,
      description:
        "Please explain where you feel there is room for you to improve, and where you want to work in next year.",
    },
    {
      id: "team-building",
      title: "Team Building",
      weightage: 20,
      description:
        "Please explain what initiatives you have taken throughout this year on learning and development of your team, and to motivate & inspire your team so that they can perform at the highest level.",
    },
    {
      id: "initiatives",
      title: "Initiatives & Contribution towards Organization Annual Goals",
      weightage: 30,
      description:
        "Please explain what things you have initiated independently, performing work with less / no supervision, and any value addition to achieve the organizational annual target.",
    },
  ],
};

// Every employee fills their own KRAs (there is no fixed list — an HR executive's KRAs and a
// production supervisor's have nothing in common), so this section's rows come from the person
// filling it, not from here. The one rule the form enforces is that the weightages they choose
// total 100, which is what makes the KRA score comparable between two people.
export const KRA_SECTION = {
  id: "kra",
  title: "Key Result Areas (KRA)",
  totalWeightage: 100,
};

export function formsFor({ isManager }) {
  return isManager ? [FORM_A, FORM_B] : [FORM_A];
}

// What one blank appraisal looks like. Stored on the appraisal itself at creation time so a later
// edit to the definitions above can't change the shape of an appraisal already in flight.
export function blankSections({ isManager }) {
  return {
    kra: [],
    ...Object.fromEntries(
      formsFor({ isManager }).map((form) => [
        form.id,
        form.points.map((p) => ({
          pointId: p.id,
          title: p.title,
          weightage: p.weightage,
          selfScore: null,
          selfRemarks: "",
          managerScore: null,
          managerRemarks: "",
        })),
      ])
    ),
  };
}
