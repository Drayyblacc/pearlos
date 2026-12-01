/**
 * The starting checklist: who holds or publishes personal details in the UK and EU, and how to make
 * them stop. Plain data, no database and no internet, so it can be read and corrected by anyone.
 *
 * Two rules were followed deliberately when writing this list.
 *
 * First, the ones marked rootCause come first. They are the feeds the other sites copy from. Getting
 * taken off a people search site while leaving the register it copies is why people pay a service for
 * years and never get clear: the listing simply comes back a few months later.
 *
 * Second, no contact address is written down here unless it is published by the organisation itself on
 * a page meant for the public. Brokers change these constantly, and a stale address that looks right is
 * how somebody ends up believing a letter was delivered when it quietly went nowhere. Where there is no
 * verified address the method is left as a web form and contactVerifiedAt stays empty, which the screen
 * shows as "contact not checked" so you know to look it up before sending.
 */

export type SeedTarget = {
  slug: string; name: string; website?: string; jurisdiction: string; category: string; method: string;
  formUrl?: string; contactEmail?: string; legalBasis: string; rootCause?: boolean; requiresId?: boolean;
  responseDays?: number; recheckDays?: number; priority: number; regulator?: string; notes?: string;
};

export const PRIVACY_TARGETS: SeedTarget[] = [
  // ---- the sources everything else copies from: do these first ----
  {
    slug: "open-electoral-register", name: "Open electoral register", website: "https://www.gov.uk/electoral-register",
    jurisdiction: "UK", category: "electoral_register", method: "council",
    formUrl: "https://www.gov.uk/electoral-register/opt-out-of-the-open-register",
    legalBasis: "source_optout", rootCause: true, priority: 1, recheckDays: 365,
    notes: "The single most useful thing on this list. The open register is sold to anyone who asks, and it is where most UK people search sites get your name and address. Ask your council's electoral services to take you off the open register. It does not affect your right to vote and it does not affect your credit file. Until this is done, listings you have had removed elsewhere will come back.",
  },
  {
    slug: "companies-house-sr01", name: "Companies House home address", website: "https://www.gov.uk/government/organisations/companies-house",
    jurisdiction: "UK", category: "registry", method: "post",
    formUrl: "https://www.gov.uk/government/publications/apply-to-remove-your-home-address-from-the-companies-house-register",
    legalBasis: "source_optout", rootCause: true, priority: 2, recheckDays: 365,
    notes: "Only if you are or have been a company director. Form SR01 removes your home address from the public register. There is a fee per document. People search sites copy director records, so this is a source worth closing.",
  },
  {
    slug: "google-results-about-you", name: "Google Search results", website: "https://www.google.com",
    jurisdiction: "GLOBAL", category: "search_engine", method: "web_form",
    formUrl: "https://myactivity.google.com/results-about-you",
    legalBasis: "voluntary", priority: 3, recheckDays: 90,
    notes: "Google's own tool. Covers phone numbers, email and home addresses, and since early 2026 also passport, driving licence and similar numbers. Important limit: it removes the result from Google, not the information from the website, so it hides the exposure without ending it. Worth doing anyway because search is how people find it.",
  },
  {
    slug: "tps", name: "Telephone Preference Service", website: "https://www.tpsonline.org.uk",
    jurisdiction: "UK", category: "preference_service", method: "web_form", formUrl: "https://www.tpsonline.org.uk",
    legalBasis: "pecr", priority: 4, recheckDays: 365,
    notes: "Free. Makes unsolicited sales calls to your number unlawful rather than merely unwanted. Register every number you use.",
  },
  {
    slug: "mps", name: "Mailing Preference Service", website: "https://www.mpsonline.org.uk",
    jurisdiction: "UK", category: "preference_service", method: "web_form", formUrl: "https://www.mpsonline.org.uk",
    legalBasis: "pecr", priority: 5, recheckDays: 365,
    notes: "Free. Reduces addressed advertising post. Voluntary for the industry, so it is not a guarantee.",
  },

  // ---- UK people search sites and directories ----
  {
    slug: "192com", name: "192.com", website: "https://www.192.com",
    jurisdiction: "UK", category: "people_search", method: "web_form", formUrl: "https://www.192.com/c01/new-request",
    legalBasis: "uk_gdpr_17", priority: 10, recheckDays: 90,
    notes: "Usually actioned within a day or two. It republishes the open electoral register and Companies House, so do those two first or your details reappear at the next refresh.",
  },
  {
    slug: "ukphonebook", name: "UKPhonebook", website: "https://www.ukphonebook.com",
    jurisdiction: "UK", category: "directory", method: "web_form", legalBasis: "uk_gdpr_17", priority: 11, recheckDays: 120,
    notes: "Find their privacy or removal page and check the address before sending.",
  },
  {
    slug: "thephonebook-bt", name: "The Phone Book (BT)", website: "https://www.thephonebook.bt.com",
    jurisdiction: "UK", category: "directory", method: "web_form", legalBasis: "uk_gdpr_17", priority: 12, recheckDays: 180,
    notes: "If you have a landline, ask your provider for an ex directory listing as well, otherwise it is republished.",
  },
  {
    slug: "peopletrace-uk", name: "PeopleTrace UK", jurisdiction: "UK", category: "people_search", method: "web_form",
    legalBasis: "uk_gdpr_17", priority: 13, recheckDays: 120, notes: "Contact route not checked. Look up their current privacy contact before sending.",
  },
  {
    slug: "lexisnexis-risk-uk", name: "LexisNexis Risk Solutions UK", website: "https://risk.lexisnexis.co.uk",
    jurisdiction: "UK", category: "data_broker", method: "web_form", legalBasis: "both", priority: 14, recheckDays: 180,
    notes: "Supplies identity and risk data to banks and insurers. Ask what they hold first: a subject access request often tells you more than an erasure request achieves, because some of it they may lawfully keep.",
  },

  // ---- credit reference agencies: the marketing side, not the credit file ----
  {
    slug: "experian-marketing", name: "Experian Marketing Services", website: "https://www.experian.co.uk",
    jurisdiction: "UK", category: "credit_marketing", method: "web_form", legalBasis: "uk_gdpr_21", priority: 20, recheckDays: 365,
    notes: "Your credit file itself cannot be erased, and asking for that will get a refusal that is entirely lawful. What you can do is object to the separate marketing and profiling business. An objection to direct marketing has no exceptions: they have to stop. Note that it does not reach organisations who already bought your data from them.",
  },
  {
    slug: "equifax-marketing", name: "Equifax marketing data", website: "https://www.equifax.co.uk",
    jurisdiction: "UK", category: "credit_marketing", method: "web_form", legalBasis: "uk_gdpr_21", priority: 21, recheckDays: 365,
    notes: "As with Experian: object to marketing use, not to the credit file.",
  },
  {
    slug: "transunion-marketing", name: "TransUnion marketing data", website: "https://www.transunion.co.uk",
    jurisdiction: "UK", category: "credit_marketing", method: "web_form", legalBasis: "uk_gdpr_21", priority: 22, recheckDays: 365,
    notes: "Formerly Callcredit. Object to marketing use, not to the credit file.",
  },

  // ---- the large international brokers ----
  {
    slug: "acxiom-liveramp", name: "Acxiom / LiveRamp", website: "https://liveramp.com",
    jurisdiction: "GLOBAL", category: "data_broker", method: "web_form", legalBasis: "both", priority: 30, recheckDays: 180,
    notes: "One of the biggest aggregators behind advertising profiles. They operate in the UK and EU, so UK GDPR applies.",
  },
  {
    slug: "epsilon", name: "Epsilon", website: "https://www.epsilon.com",
    jurisdiction: "GLOBAL", category: "data_broker", method: "web_form", legalBasis: "both", priority: 31, recheckDays: 180,
  },
  {
    slug: "oracle-advertising", name: "Oracle Advertising data", website: "https://www.oracle.com",
    jurisdiction: "GLOBAL", category: "data_broker", method: "web_form", legalBasis: "both", priority: 32, recheckDays: 365,
    notes: "Oracle has been winding its advertising data business down. Worth one request to confirm nothing is held.",
  },

  // ---- US people search sites. They hold UK and EU residents too, so UK GDPR is a fair instrument ----
  {
    slug: "whitepages", name: "Whitepages", website: "https://www.whitepages.com", jurisdiction: "US",
    category: "people_search", method: "web_form", legalBasis: "uk_gdpr_17", priority: 40, recheckDays: 90,
    notes: "US sites argue about whether UK rules reach them. In practice most honour a clearly worded request, and a refusal still gives you something to show the ICO.",
  },
  { slug: "spokeo", name: "Spokeo", website: "https://www.spokeo.com", jurisdiction: "US", category: "people_search", method: "web_form", legalBasis: "uk_gdpr_17", priority: 41, recheckDays: 90 },
  { slug: "radaris", name: "Radaris", website: "https://radaris.com", jurisdiction: "US", category: "people_search", method: "web_form", legalBasis: "uk_gdpr_17", priority: 42, recheckDays: 90, notes: "Known for listings reappearing. Worth re-checking more often than most." },
  { slug: "beenverified", name: "BeenVerified", website: "https://www.beenverified.com", jurisdiction: "US", category: "people_search", method: "web_form", legalBasis: "uk_gdpr_17", priority: 43, recheckDays: 90 },
  { slug: "intelius", name: "Intelius", website: "https://www.intelius.com", jurisdiction: "US", category: "people_search", method: "web_form", legalBasis: "uk_gdpr_17", priority: 44, recheckDays: 90 },
  { slug: "peoplefinders", name: "PeopleFinders", website: "https://www.peoplefinders.com", jurisdiction: "US", category: "people_search", method: "web_form", legalBasis: "uk_gdpr_17", priority: 45, recheckDays: 90 },
  { slug: "truepeoplesearch", name: "TruePeopleSearch", website: "https://www.truepeoplesearch.com", jurisdiction: "US", category: "people_search", method: "web_form", legalBasis: "uk_gdpr_17", priority: 46, recheckDays: 90 },
  { slug: "fastpeoplesearch", name: "FastPeopleSearch", website: "https://www.fastpeoplesearch.com", jurisdiction: "US", category: "people_search", method: "web_form", legalBasis: "uk_gdpr_17", priority: 47, recheckDays: 90 },
  {
    slug: "mylife", name: "MyLife", website: "https://www.mylife.com", jurisdiction: "US", category: "people_search",
    method: "web_form", legalBasis: "uk_gdpr_17", priority: 48, recheckDays: 90,
    notes: "Publishes a scored reputation profile, which is the sort of automated judgement UK and EU rules take a dim view of. Say so in the request.",
  },
];
