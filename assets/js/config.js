/* =====================================================================
   Settings and wording for the Genomic Medicine admissions assessment.
   This is the only file of the site that you should need to change.

   Everything here is public. Never put the password or any question of the
   real assessment in it: those belong in the Google script
   (google-script/README.md).
   ===================================================================== */
window.GMA_CONFIG = {
  /* The address of your Google script's web app. It ends in /exec. Until it is filled in, the practice version works and
     the assessment itself says that it isn't connected yet. */
  script: 'https://script.google.com/macros/s/AKfycbzRY5W0yNUizO-1IPKJBxFU3rJmSfOzxcGTpcttGEOa112wYsXMlcBHyZ95nR4MuGR3GQ/exec',

  /* What applicants choose from when they sign in. */
  courses: ['MPhil in Genomic Medicine', 'MRes in Genomic Medicine', 'Both courses'],

  /* How the 45 minutes are laid out, for the picture on the first page. (During the assessment, the parts come from the
     Google script. If you change the paper's parts or minutes there, change them here too.) */
  plan: {
    minutes: 45,
    checkMinutes: 3,
    parts: [
      { id: 'A', title: 'Reasoning', minutes: 8, about: 'Four multiple-choice questions', questions: [{ type: 'choice' }, { type: 'choice' }, { type: 'choice' }, { type: 'choice' }] },
      { id: 'B', title: 'An unexpected finding', minutes: 20, about: 'Explain a puzzling result, then design a study to test one of your ideas', questions: [{ type: 'list', minutes: 8 }, { type: 'text', minutes: 12 }] },
      { id: 'C', title: 'A decision', minutes: 14, about: 'Weigh up a problem that has no easy answer', questions: [{ type: 'text', minutes: 14 }] }
    ]
  },

  /* The rules. They are shown on the first page, again just before the clock starts, and during the assessment (Rules). */
  rules: {
    why: 'The written questions have no right answer. We want to see how you think, so an idea of your own, roughly put, will do better than a polished answer that is not yours.',
    can: [
      'A laptop or desktop computer with a keyboard, with only this page open',
      'Blank paper and a pen, for rough notes',
      'The spelling checker in the answer boxes',
      'Anything we’ve agreed with you beforehand, such as extra time or assistive software'
    ],
    cannot: [
      '<b>AI of any kind</b>, such as ChatGPT, Claude, Copilot or Gemini, or the AI built into browsers, phones, keyboards and writing tools like Grammarly. This includes using it for ideas, to check facts, to translate or to improve your English',
      'The internet, apart from this page',
      'Books, notes or files',
      'Help from anyone else',
      'Your phone, or any second screen or device'
    ],
    consequence: 'If your answers turn out not to be your own work, we may not consider your application any further. If you’re interviewed, you may be asked to talk about what you wrote.'
  },

  /* What applicants tick before the clock starts, and confirm when they submit. {name} is their name. */
  declarations: {
    start: [
      'I’m {name}, and I’m doing this assessment myself.',
      'I will not use AI, the internet, notes or anyone else’s help.',
      'I will not copy, photograph or pass on the questions, now or later.'
    ],
    end: 'These answers are my own work. I did not use AI, and nobody helped me.'
  },

  /* What the page records, and where applicants can read about their information. */
  record: {
    text: 'So that the assessment is fair to everyone, this page keeps a record while you work: how long you spend on each question, when you type and when you pause, how your answers grow, and each time you leave the page or try to paste something in. It does not use your camera or microphone, and it cannot see anything else on your computer.',
    use: 'You do not lose marks for anything in this record. If something looks odd, a person will read it, and may ask you about it.',
    notice: 'https://www.information-compliance.admin.cam.ac.uk/data-protection/applicant-data',
    noticeText: 'How the University uses applicants’ personal information'
  },

  /* Where applicants should turn for help. */
  help: 'reply to your invitation email',

  /* How often, in seconds, the answers are sent to the Google script while somebody is writing. (They are also kept in
     the browser, a second after each change.) */
  saveEvery: 45,

  /* The prefix of everything the site keeps in the applicant's browser. */
  storePrefix: 'gma'
};
