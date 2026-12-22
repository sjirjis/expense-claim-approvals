// Rules and words used by both the server and the page, so they can't disagree.
export const LIMIT_CENTS = 50000;
export const REMIND_AFTER_DAYS = 2;

export const PEOPLE = {
  maya: { id: 'maya', name: 'Maya Ortiz', role: 'employee', job: 'Employee', what: 'sends claims' },
  dana: { id: 'dana', name: 'Dana Whitfield', role: 'manager', job: 'Manager', what: 'decides' },
  sam: { id: 'sam', name: 'Sam Rivera', role: 'finance', job: 'Finance', what: 'pays' },
  theo: { id: 'theo', name: 'Theo Park', role: 'employee', job: 'Employee', what: '' },
};
export const VIEWERS = ['maya', 'dana', 'sam'];

export const CATEGORIES = ['Travel', 'Meals', 'Event supplies', 'Lodging', 'Other'];

export const RECEIPTS = {
  market: { label: 'Supplies receipt', hint: 'ordinary', cents: 18625, category: 'Event supplies', title: 'Candles and ribbon for the Alder dinner' },
  hotel: { label: 'Hotel bill', hint: 'over $500', cents: 64200, category: 'Lodging', title: 'Two nights for the lakeside wedding' },
  train: { label: 'Train ticket', hint: 'ordinary', cents: 5700, category: 'Travel', title: 'Train to the supplier showroom' },
  parking: { label: 'Parking stub', hint: 'used before', cents: 2400, category: 'Travel', title: 'Parking at the venue' },
  taxi: { label: 'Cab receipt', hint: 'used before', cents: 3840, category: 'Travel', title: 'Cab to the venue walkthrough' },
  lunch: { label: 'Lunch receipt', hint: 'used before', cents: 8650, category: 'Meals', title: 'Client tasting lunch' },
};

export const STATUS = {
  waiting: 'Waiting for approval',
  question: 'Question for employee',
  second: 'Needs second approval',
  approved: 'Approved, not yet paid',
  rejected: 'Rejected',
  paid: 'Paid',
};

export const money = (cents) => '$' + (cents / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

// Who may do what, by role and status. The server enforces this; the page only uses it to draw buttons.
export function actionsFor(claim, person) {
  const { status, who } = claim;
  if (status === 'question') return person.id === who ? ['answer'] : [];
  if (status === 'waiting') {
    // A manager still sees the buttons on their own claim, so the refusal can be shown.
    if (person.role === 'manager') return ['approve', 'reject', 'ask'];
    return person.role === 'finance' && who === 'dana' ? ['approve', 'reject', 'ask'] : [];
  }
  if (status === 'second') return person.role === 'finance' ? ['approve', 'reject', 'ask'] : [];
  if (status === 'approved') return person.role === 'finance' ? ['pay'] : [];
  return [];
}

export function canSee(claim, person) {
  if (person.role === 'manager') return true;
  if (claim.who === person.id) return true;
  return person.role === 'finance' && (!!claim.reached_finance || claim.who === 'dana');
}
