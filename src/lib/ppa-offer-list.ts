/* The 96 people Chloe listed on 12/09/2026 as OK for the pay-per-appointment
   offer (team/reports/pay-per-appointment-offer-list-12-09.html), agency GHL
   account. Contact ids were matched from her live read of the same day
   (sales sheet / board / Win-back list). Words, price and last contact are
   copied as she wrote them. Nothing here is live: the page re-checks every
   person in GHL before showing a tick box. */
export type OfferGroup = "winback" | "demo" | "board";
export type OfferPerson = { id: string; name: string; group: OfferGroup; words: string; price: string; last: string; note?: string };

export const OFFER_LIST_DATE = "2026-12-09";

export const OFFER_GROUPS: Record<OfferGroup, string> = {
  winback: "Past clients who said yes to the Win-back text",
  demo: "Had a demo and did not close (demo date on the sales sheet)",
  board: "On the board as \"didn't close\", demo not proven",
};

export const OFFER_PEOPLE: OfferPerson[] = [
  {
    "id": "cJrfa2gwggitioDhPTQz",
    "name": "Aleksandra Maniuse",
    "group": "winback",
    "words": "11/05/2026: \"Ok let's try $400 and see how it works first week\" ; booked a call 11/13",
    "price": "$450, agreed to $400",
    "last": "11/16/2026"
  },
  {
    "id": "SQAtYuql6NqURR7SL6gz",
    "name": "Alfrania Guzman",
    "group": "winback",
    "words": "11/07/2026 (Spanish): if she does not pay for ads \"it is good\" ; then asked why $60 and not $30",
    "price": "not said",
    "last": "11/19/2026"
  },
  {
    "id": "DQscYrI0Ux4iKEYHUCIa",
    "name": "An Nguyen",
    "group": "winback",
    "words": "11/11/2026: \"We can try\" ; \"may be Monday\"",
    "price": "$650, can go $500 (over the limit)",
    "last": "11/19/2026"
  },
  {
    "id": "Z5k4WF4WuW3wpOsAV9wV",
    "name": "Ana Paula Magno",
    "group": "winback",
    "words": "11/11/2026: \"Yes, we can try\", \"How can we start it?\" ; 11/19: \"Yes again\" ; got a call link, no call booked",
    "price": "not said",
    "last": "11/19/2026"
  },
  {
    "id": "HYGcdT31KrhQqYQf5Gc5",
    "name": "Chi A",
    "group": "winback",
    "words": "11/06/2026: \"I am interested but I just need some time… Give me till Jan\"",
    "price": "not said",
    "last": "11/06/2026"
  },
  {
    "id": "zOYKIPTn5ts1TUV8qtMg",
    "name": "Cristal Torres",
    "group": "winback",
    "words": "10/27/2026 (Spanish): asked for a time to talk, husband wants to join ; 11/05: says the total is $110, not $60",
    "price": "not said",
    "last": "11/19/2026"
  },
  {
    "id": "xqTY87OWVpkH9V2zmXXN",
    "name": "Daisy Quimby",
    "group": "winback",
    "words": "11/07/2026: \"I'd love to chat next week about preparing for my next PMU advertisement\" ; call 11/12 ; opens again in January",
    "price": "not said",
    "last": "11/12/2026"
  },
  {
    "id": "HuxZl8wByIjCZ2nnBfl6",
    "name": "Donna Harris",
    "group": "winback",
    "words": "11/06/2026: \"What do I pay you per paying client?\"",
    "price": "$650 (over the limit)",
    "last": "11/19/2026"
  },
  {
    "id": "Myv9sniw6jJaGVEXlYuX",
    "name": "Hien M Nguyen",
    "group": "winback",
    "words": "11/11/2026: \"That is ok\"",
    "price": "$450 (over the limit)",
    "last": "11/19/2026"
  },
  {
    "id": "QE6SypbABQYERBovGS19",
    "name": "Jenny Won",
    "group": "winback",
    "words": "11/07/2026: asked to do the call meeting earlier the same day",
    "price": "not said",
    "last": "11/27/2026"
  },
  {
    "id": "l0rEaK4g93B1etyXCfzG",
    "name": "Julie Tran",
    "group": "winback",
    "words": "10/25/2026: \"Sure?\" (weak yes)",
    "price": "not said",
    "last": "11/19/2026"
  },
  {
    "id": "YECD0zubXF6XL8TPeMfp",
    "name": "Khrystyna Znak",
    "group": "winback",
    "words": "11/06/2026: \"$370\" and \"How much you charge?\"",
    "price": "$370",
    "last": "11/19/2026"
  },
  {
    "id": "LZLGhrKBPBOZGYIyuErC",
    "name": "Lindsay Buonavolanto",
    "group": "winback",
    "words": "10/25/2026: \"Hi yes please\"",
    "price": "$550 (over the limit)",
    "last": "12/09/2026"
  },
  {
    "id": "8qlhqRshUWJDQgJkUGYv",
    "name": "Linsey King",
    "group": "winback",
    "words": "10/25/2026: \"Oh that's great! What is your fee for each appt?\"",
    "price": "$500 to $550 (over the limit)",
    "last": "11/27/2026"
  },
  {
    "id": "Dp6ZMAnSf49oeBdc43f8",
    "name": "Lissa Montenegro",
    "group": "winback",
    "words": "11/09/2026: \"I would like details on the pay-per-appointment… won't be able to start until January\"",
    "price": "$550 to $600 (over the limit)",
    "last": "12/08/2026"
  },
  {
    "id": "0JTphY3bU04fDkglwPX2",
    "name": "Mary K",
    "group": "winback",
    "words": "11/24/2026: \"Can you make a better price for me? If so, I can start working with you from Sunday\" ; asked for a $35 fee",
    "price": "$399",
    "last": "11/24/2026"
  },
  {
    "id": "rrvaW0e2Gouvka7FmKQR",
    "name": "Naama Hasid",
    "group": "winback",
    "words": "11/10/2026: had the Zoom ; 11/22 (Hebrew): on vacation, has to delay, \"I will talk to you when I am ready\"",
    "price": "not said",
    "last": "11/23/2026"
  },
  {
    "id": "uvUUZwrIB8uLvR0LjKAL",
    "name": "Nicca Shelton",
    "group": "winback",
    "words": "11/24/2026: \"yes i would like that\" ; we asked her price, no answer",
    "price": "not said",
    "last": "11/24/2026"
  },
  {
    "id": "dsut2ViEitJuYylYlTID",
    "name": "Nyadoar David Wal",
    "group": "winback",
    "words": "11/14/2026: \"Yes\"",
    "price": "not said",
    "last": "11/19/2026"
  },
  {
    "id": "uoU68enWtMRnKQdMENme",
    "name": "Samantha Harris",
    "group": "winback",
    "words": "11/06/2026: \"Yes sure no problem\"",
    "price": "$495 (over the limit)",
    "last": "11/19/2026"
  },
  {
    "id": "vrUnYozjGjWrxi6snidd",
    "name": "Stacey White",
    "group": "winback",
    "words": "10/23/2026: \"Sure also do I have to do cold calls and is there ai assistant included?\"",
    "price": "not said",
    "last": "11/27/2026"
  },
  {
    "id": "WehCsa6xAeZ95ul0bz08",
    "name": "Stacyann Lamey",
    "group": "winback",
    "words": "10/29/2026: \"How does this work? Do we still run ads?\"",
    "price": "not said",
    "last": "11/19/2026"
  },
  {
    "id": "oziAvLtAkHqsLZm7mLVT",
    "name": "Wendy Kaaki",
    "group": "winback",
    "words": "11/15/2026: \"Talk tomorrow for sure\" ; waiting for her inspection ; call 11/16",
    "price": "not said",
    "last": "11/16/2026"
  },
  {
    "id": "CH4FNIIzftMbYDawN5JX",
    "name": "Adriana Tafoya",
    "group": "demo",
    "words": "her last text or call: 08/21/2026",
    "price": "$450 (over the limit)",
    "last": "12/03/2026",
    "note": "demo August 20, 2026 (Maria), sheet says \"Didn't Close\""
  },
  {
    "id": "bUdeaF6OxY4t30Db1V8N",
    "name": "Alma Macias",
    "group": "demo",
    "words": "08/18: not now, paying for a $4k training, \"after that we can\"",
    "price": "price not on file",
    "last": "11/27/2026",
    "note": "demo August 16, 2026 (Maria), sheet says \"Didn't Close\""
  },
  {
    "id": "RiKT2GvczdyWWbDznWkm",
    "name": "Amanda Garza",
    "group": "demo",
    "words": "her last text or call: never",
    "price": "price not on file",
    "last": "12/03/2026",
    "note": "demo July 13, 2026 (Nicolas), sheet says \"Didn't Close\""
  },
  {
    "id": "SyBysnIAXMRvNwustESm",
    "name": "Anh Nguyen",
    "group": "demo",
    "words": "08/11: \"very interested… but it's over my budget\"",
    "price": "$330",
    "last": "09/15/2026",
    "note": "demo August 10, 2026 (Maria), sheet says \"Didn't Close\""
  },
  {
    "id": "uvp6TTXHjzmpPEvur2bo",
    "name": "Ava Thanh",
    "group": "demo",
    "words": "her last text or call: 07/08/2026",
    "price": "$450 (over the limit)",
    "last": "12/02/2026",
    "note": "demo July 9, 2026 (Nicolas), sheet says \"Didn't Close\""
  },
  {
    "id": "fyk5wRJqyFHwC86UqXbP",
    "name": "Carol Perez",
    "group": "demo",
    "words": "her last text or call: 06/05/2026",
    "price": "price not on file",
    "last": "11/24/2026",
    "note": "demo June 5, 2026 (Natassa), sheet says \"Didn't Close\""
  },
  {
    "id": "xRbHhdpXa5mYTlg7FYbx",
    "name": "Carolina Marler",
    "group": "demo",
    "words": "her last text or call: 11/06/2026",
    "price": "price not on file",
    "last": "12/07/2026",
    "note": "demo November 5, 2026 (Nicolas), sheet says \"Didn't Close\""
  },
  {
    "id": "tvUGWPvV5pE9OZWweAo1",
    "name": "Cherie Scalzi",
    "group": "demo",
    "words": "11/10: sick, \"let me reach out when I am back\"; label pay per appointment offered",
    "price": "price not on file",
    "last": "12/04/2026",
    "note": "demo November 3, 2026 (Nicolas), sheet says \"Didn't Close\""
  },
  {
    "id": "G6U0ZwODGtzJCciOojCR",
    "name": "Christianne",
    "group": "demo",
    "words": "09/27: decided not to move forward",
    "price": "$1000 (over the limit)",
    "last": "12/03/2026",
    "note": "demo September 19, 2026 (Nicolas), sheet says \"Didn't Close\""
  },
  {
    "id": "qOA0ZERo5TLI0znW9kFS",
    "name": "Christine Bakelaar",
    "group": "demo",
    "words": "her last text or call: 10/28/2026",
    "price": "price not on file",
    "last": "12/05/2026",
    "note": "demo October 28, 2026 (Jennifer), sheet says \"Didn't Close (Had no money)\""
  },
  {
    "id": "1qbIZzl1p8WRuPs7XacR",
    "name": "Dagoberto Bedolla-Garcia",
    "group": "demo",
    "words": "09/18: \"way over my budget at the moment\"",
    "price": "price not on file",
    "last": "12/03/2026",
    "note": "demo September 8, 2026 (Maria), sheet says \"Didn't Close\""
  },
  {
    "id": "Ur1rWBtr8MKQHEN3WZ3W",
    "name": "Dazzline Vega",
    "group": "demo",
    "words": "09/28: asked to confirm the monthly price",
    "price": "price not on file",
    "last": "12/03/2026",
    "note": "demo September 9, 2026 (Maria), sheet says \"Didn't Close\""
  },
  {
    "id": "14EiXVkiWZmTcthDpeFn",
    "name": "Elena Tonegari",
    "group": "demo",
    "words": "07/30: on vacation, back after 08/07",
    "price": "$450 (over the limit)",
    "last": "07/30/2026",
    "note": "demo July 7, 2026 (Nicolas), sheet says \"Didn't Close\""
  },
  {
    "id": "YpzVvxTdeui7JllAxG3U",
    "name": "Eric Nguyen",
    "group": "demo",
    "words": "11/18: will tell us when ready, has a new location",
    "price": "price not on file",
    "last": "12/06/2026",
    "note": "demo November 9, 2026 (Diego), sheet says \"Didn't Close\""
  },
  {
    "id": "nSiPkQwggGm3iUivAxPh",
    "name": "Genevieve Erickson",
    "group": "demo",
    "words": "her last text or call: 06/09/2026",
    "price": "price not on file",
    "last": "11/24/2026",
    "note": "demo June 9, 2026 (Natassa), sheet says \"Didn't Close\""
  },
  {
    "id": "yNhnjMGaJH7gebyqSevV",
    "name": "Hang Nguyen",
    "group": "demo",
    "words": "her last text or call: 09/10/2026",
    "price": "$400",
    "last": "11/17/2026",
    "note": "demo September 2, 2026 (Maria), sheet says \"Didn't Close\""
  },
  {
    "id": "XgrgG0gx35dfVhdtQxnQ",
    "name": "Hannah Le",
    "group": "demo",
    "words": "her last text or call: 07/02/2026",
    "price": "price not on file",
    "last": "11/24/2026",
    "note": "demo July 2, 2026 (Nicolas), sheet says \"Didn't Close\""
  },
  {
    "id": "X2JrcBVxMNWoHhmOeWXE",
    "name": "Helen",
    "group": "demo",
    "words": "10/20: \"I definitely want to work with you\", needs time",
    "price": "price not on file",
    "last": "12/08/2026",
    "note": "demo October 19, 2026 (Diego), sheet says \"Didn't Close\""
  },
  {
    "id": "B2f4TuVOMzjjhFhr3gfT",
    "name": "Ian Macpherson",
    "group": "demo",
    "words": "09/18: busy at work, asked to push",
    "price": "price not on file",
    "last": "12/04/2026",
    "note": "demo September 9, 2026 (Nicolas), sheet says \"Didn't Close\""
  },
  {
    "id": "DzPxzVcSEj5Drfnj5UBJ",
    "name": "Jennifer Phung",
    "group": "demo",
    "words": "08/23: decided to hold off",
    "price": "price not on file",
    "last": "12/03/2026",
    "note": "demo August 24, 2026 (Maria), sheet says \"Didn't Close\""
  },
  {
    "id": "smw58YFztfZLmTotSytd",
    "name": "Jere Townsend",
    "group": "demo",
    "words": "her last text or call: 09/07/2026",
    "price": "price not on file",
    "last": "12/03/2026",
    "note": "demo September 8, 2026 (Jennifer), sheet says \"Didn't Close\""
  },
  {
    "id": "gbxwxNtbdlzEiqaWXVb9",
    "name": "Jessie",
    "group": "demo",
    "words": "her last text or call: 10/24/2026",
    "price": "$795 (over the limit)",
    "last": "11/25/2026",
    "note": "demo October 20, 2026 (Diego), sheet says \"Didn't Close\""
  },
  {
    "id": "vsZ4BpNlOqLGl6rRpUXi",
    "name": "Katie Alexander",
    "group": "demo",
    "words": "10/02: \"Going to pass\" (the numbers did not work for her)",
    "price": "$400",
    "last": "12/06/2026",
    "note": "demo September 29, 2026 (Jennifer), sheet says \"Didn't Close\""
  },
  {
    "id": "5aIMCN6QwFNbVrgjc8kk",
    "name": "Kelly Poka",
    "group": "demo",
    "words": "06/16: \"We definitely want to do it\", 07/31 will follow up",
    "price": "$550 (over the limit)",
    "last": "08/14/2026",
    "note": "demo June 16, 2026 (Natassa), sheet says \"Didn't Close\""
  },
  {
    "id": "eLsUH4sRwSgF3GehMdBT",
    "name": "Kiersa Betts",
    "group": "demo",
    "words": "06/22: \"I don't have the funds anymore\"; 07/09 asked for a free month",
    "price": "$300",
    "last": "07/09/2026",
    "note": "demo June 7, 2026 (Nicolas), sheet says \"Didn't Close\""
  },
  {
    "id": "u4NEn2Lj448higjZc3oj",
    "name": "Kristy Aldrich",
    "group": "demo",
    "words": "07/16: \"not able to afford it at this time\"",
    "price": "price not on file",
    "last": "10/25/2026",
    "note": "demo July 10, 2026 (Nicolas), sheet says \"Didn't Close\""
  },
  {
    "id": "kvcXSqTmdyFdGmtadRTe",
    "name": "Lana Yu",
    "group": "demo",
    "words": "her last text or call: 08/08/2026",
    "price": "price not on file",
    "last": "11/20/2026",
    "note": "demo August 5, 2026 (Nicolas), sheet says \"Didn't Close\""
  },
  {
    "id": "K1Q00VmzdXRR6dWIUhBG",
    "name": "Lara",
    "group": "demo",
    "words": "her last text or call: 07/25/2026",
    "price": "$300",
    "last": "11/24/2026",
    "note": "demo July 25, 2026 (Maria), sheet says \"Didn't Close\""
  },
  {
    "id": "cpBv2FRXKGLF8OI9N4xn",
    "name": "Lesly Perez",
    "group": "demo",
    "words": "08/27: price not in budget this month",
    "price": "$350",
    "last": "12/06/2026",
    "note": "demo August 25, 2026 (Nicolas), sheet says \"Didn't Close\""
  },
  {
    "id": "B3Gkpu3tGEgRk0WS06FU",
    "name": "Lisa Hughes",
    "group": "demo",
    "words": "her last text or call: 08/04/2026",
    "price": "price not on file",
    "last": "12/06/2026",
    "note": "demo August 4, 2026 (Maria), sheet says \"Didn't Close\""
  },
  {
    "id": "dhjx0HSkTszKtJfCTfJO",
    "name": "Louie Anthony",
    "group": "demo",
    "words": "her last text or call: 09/21/2026",
    "price": "$550 (over the limit)",
    "last": "12/03/2026",
    "note": "demo September 21, 2026 (Diego), sheet says \"Didn't Close\""
  },
  {
    "id": "hjKmnLCdy2nnGvII8pqN",
    "name": "Madelein Geber",
    "group": "demo",
    "words": "09/17: will not move forward at this time",
    "price": "$600 (over the limit)",
    "last": "12/07/2026",
    "note": "demo September 15, 2026 (Nicolas), sheet says \"Didn't Close\""
  },
  {
    "id": "VGFVLIUNZB6mybo5p1M8",
    "name": "Makenzie Child",
    "group": "demo",
    "words": "08/30: nervous without a money-back guarantee",
    "price": "price not on file",
    "last": "12/03/2026",
    "note": "demo August 27, 2026 (Nicolas), sheet says \"Didn't Close\""
  },
  {
    "id": "yeyfH7XuVkx78Ag4kQW5",
    "name": "Manna Ly",
    "group": "demo",
    "words": "07/28: was reading the contract",
    "price": "price not on file",
    "last": "08/07/2026",
    "note": "demo July 27, 2026 (Maria), sheet says \"Didn't Close\""
  },
  {
    "id": "M95UJ4FZSPiQF5Fr303D",
    "name": "Mariella Olvera",
    "group": "demo",
    "words": "her last text or call: 10/06/2026",
    "price": "price not on file",
    "last": "12/04/2026",
    "note": "demo October 6, 2026 (Diego), sheet says \"Didn't Close\""
  },
  {
    "id": "tEFInqcore3DJRiwEnb5",
    "name": "Mary Vasconez",
    "group": "demo",
    "words": "her last text or call: 07/08/2026",
    "price": "$300",
    "last": "12/04/2026",
    "note": "demo July 9, 2026 (Nicolas), sheet says \"Didn't Close\""
  },
  {
    "id": "K8lpnGnSl6dELkZwV41p",
    "name": "Mengru Bai",
    "group": "demo",
    "words": "11/26: \"I would like to see results first\", does not want to be locked",
    "price": "price not on file",
    "last": "12/06/2026",
    "note": "demo November 16, 2026 (Diego), sheet says \"Didn't Close\""
  },
  {
    "id": "XKbGXrw72n8rBSYffOaO",
    "name": "Mimi Nicholson",
    "group": "demo",
    "words": "10/19: waiting for her lease",
    "price": "$300",
    "last": "11/25/2026",
    "note": "demo October 12, 2026 (Diego), sheet says \"Didn't Close\""
  },
  {
    "id": "s0w9AqhxXbDsEWEVNmlH",
    "name": "Nina Truong",
    "group": "demo",
    "words": "her last text or call: never",
    "price": "price not on file",
    "last": "11/14/2026",
    "note": "demo August 4, 2026 (Maria), sheet says \"Didn't Close (Had no money)\""
  },
  {
    "id": "aAxnArOy2VTCgaKkmeMR",
    "name": "Patricia Osorio",
    "group": "demo",
    "words": "her last text or call: 08/01/2026",
    "price": "price not on file",
    "last": "11/16/2026",
    "note": "demo August 1, 2026 (Maria), sheet says \"Didn't Close\""
  },
  {
    "id": "YH5y4KrlO3ICSWSIRSxP",
    "name": "Perla Nava",
    "group": "demo",
    "words": "07/28: \"this service just isn't for me\"",
    "price": "$100",
    "last": "11/17/2026",
    "note": "demo July 28, 2026 (Maria), sheet says \"Didn't Close\""
  },
  {
    "id": "4Fv5mLswKQKa6hHTHTm8",
    "name": "Pita",
    "group": "demo",
    "words": "09/21: needs time for the decision",
    "price": "price not on file",
    "last": "12/03/2026",
    "note": "demo September 19, 2026 (Diego), sheet says \"Didn't Close\""
  },
  {
    "id": "cEkiqr2zLxP7TGiEWsbi",
    "name": "Saide Zam",
    "group": "demo",
    "words": "her last text or call: 07/07/2026",
    "price": "$450 (over the limit)",
    "last": "12/03/2026",
    "note": "demo July 9, 2026 (Nicolas), sheet says \"Didn't Close\""
  },
  {
    "id": "XVIh8gxZJUrfj7oX29Fx",
    "name": "Samantha Murphy",
    "group": "demo",
    "words": "07/28: \"not interested at this time\"",
    "price": "$375",
    "last": "12/03/2026",
    "note": "demo July 27, 2026 (Maria), sheet says \"Didn't Close\""
  },
  {
    "id": "BIPHx6dMoPbPdvIzanXa",
    "name": "Shaena Santana",
    "group": "demo",
    "words": "her last text or call: never",
    "price": "price not on file",
    "last": "12/05/2026",
    "note": "demo October 9, 2026 (Diego), sheet says \"Didn't Close\""
  },
  {
    "id": "qI6sVp5xDRKPvmabdZWu",
    "name": "Sophina Miotto",
    "group": "demo",
    "words": "10/20: \"out of my budget\"; team asked 10/31 about pay per appointment, no answer",
    "price": "price not on file",
    "last": "11/25/2026",
    "note": "demo October 5, 2026 (Diego), sheet says \"Didn't Close\""
  },
  {
    "id": "Urrq1TNnPcNBQljmGmBn",
    "name": "Stephanie Ogaza",
    "group": "demo",
    "words": "her last text or call: 10/22/2026",
    "price": "price not on file",
    "last": "12/07/2026",
    "note": "demo October 22, 2026 (Diego), sheet says \"Didn't Close\""
  },
  {
    "id": "4qXZADMoHlaJFWYpfhJg",
    "name": "Suzanne Mckay",
    "group": "demo",
    "words": "her last text or call: 10/15/2026",
    "price": "$650 (over the limit)",
    "last": "12/07/2026",
    "note": "demo October 13, 2026 (Diego), sheet says \"Didn't Close\""
  },
  {
    "id": "G4Qj7hbubj3PubELI77L",
    "name": "Tiffany",
    "group": "demo",
    "words": "06/30: asked for about 30 days to fix her brand first",
    "price": "price not on file",
    "last": "10/04/2026",
    "note": "demo June 17, 2026 (Nicolas), sheet says \"Didn't Close\""
  },
  {
    "id": "Kx5xYFuVg9E9q13YRASv",
    "name": "Uyen Phan",
    "group": "demo",
    "words": "her last text or call: 08/11/2026",
    "price": "price not on file",
    "last": "12/06/2026",
    "note": "demo August 11, 2026 (Maria), sheet says \"Didn't Close\""
  },
  {
    "id": "TYL8R9xX9LrrujcdPo6o",
    "name": "Vivian Tran",
    "group": "demo",
    "words": "her last text or call: 06/26/2026",
    "price": "price not on file",
    "last": "11/24/2026",
    "note": "demo June 28, 2026 (Nicolas), sheet says \"Didn't Close\""
  },
  {
    "id": "K5lP1F0qc5gL4mDLZNp6",
    "name": "Yadira",
    "group": "demo",
    "words": "her last text or call: 09/17/2026",
    "price": "price not on file",
    "last": "12/06/2026",
    "note": "demo September 17, 2026 (Jennifer), sheet says \"Didn't Close (Had no money)\""
  },
  {
    "id": "dhGP89Nv3HxipB5fVlQQ",
    "name": "Yeng",
    "group": "demo",
    "words": "10/22: will get back to Jennifer",
    "price": "price not on file",
    "last": "12/05/2026",
    "note": "demo August 22, 2026 (Maria), sheet says \"Didn't Close\""
  },
  {
    "id": "EFSszvoOFhAnmhWkWc44",
    "name": "Bridgette",
    "group": "board",
    "words": "09/19: \"No\"",
    "price": "$300",
    "last": "12/03/2026",
    "note": "board stage \"Showed - Didn't Close\" only (since 08/28/2026): demo date NOT proven"
  },
  {
    "id": "gwSuQCAJ4NvFvI8j4x4m",
    "name": "Bryanna Stalling",
    "group": "board",
    "words": "her last text or call: 05/19/2026",
    "price": "price not on file",
    "last": "09/17/2026",
    "note": "board stage \"Don't have money\" only (since 06/09/2026): demo date NOT proven"
  },
  {
    "id": "QMxmvF1IPv6tpHpqXvL7",
    "name": "Desiree Zappulla",
    "group": "board",
    "words": "her last text or call: 06/29/2026",
    "price": "price not on file",
    "last": "10/08/2026",
    "note": "sheet says \"Didn't Close (Had no money)\" but no demo date: showed NOT proven"
  },
  {
    "id": "W1UtCW1ImaXeqv6C4nsK",
    "name": "Estefany D",
    "group": "board",
    "words": "her last text or call: never",
    "price": "price not on file",
    "last": "12/07/2026",
    "note": "sheet says \"Didn't Close (Had no money)\" but no demo date: showed NOT proven"
  },
  {
    "id": "YuQs93PMThxtjZTh67ie",
    "name": "Farzana Ahmadi",
    "group": "board",
    "words": "her last text or call: never",
    "price": "price not on file",
    "last": "11/08/2026",
    "note": "sheet says \"Didn't Close (Had no money)\" but no demo date: showed NOT proven"
  },
  {
    "id": "IZNAvAz26MFFQaqVR1UC",
    "name": "Jen",
    "group": "board",
    "words": "06/01: cannot commit to a monthly payment",
    "price": "price not on file",
    "last": "09/10/2026",
    "note": "board stage \"Don't have money\" only (since 06/01/2026): demo date NOT proven"
  },
  {
    "id": "DyARk0XjeXFDGPZ7HLkT",
    "name": "Kimlien Ma",
    "group": "board",
    "words": "09/26: asked for the agreement before deciding",
    "price": "price not on file",
    "last": "11/12/2026",
    "note": "board stage \"Didn't Close (Follow-Up Messages)\" only (since 09/15/2026): demo date NOT proven"
  },
  {
    "id": "hFvb7G11cRcIE9X0aQzo",
    "name": "Lana Nguyen",
    "group": "board",
    "words": "her last text or call: 08/26/2026",
    "price": "price not on file",
    "last": "12/05/2026",
    "note": "board stage \"Don't have money\" only (since 08/26/2026): demo date NOT proven"
  },
  {
    "id": "h2PlHybNxTsJeWMdgJUa",
    "name": "Larson Michelle",
    "group": "board",
    "words": "06/11: \"unable to afford your services at this time\"",
    "price": "price not on file",
    "last": "11/24/2026",
    "note": "board stage \"Don't have money\" only (since 06/11/2026): demo date NOT proven"
  },
  {
    "id": "z9rygaNDbNw9aUzSrGyd",
    "name": "Lenna Nguyen",
    "group": "board",
    "words": "her last text or call: 08/21/2026",
    "price": "price not on file",
    "last": "12/06/2026",
    "note": "sheet says \"Didn't Close\" but no demo date: showed NOT proven"
  },
  {
    "id": "aeQnyWabSnB1ZzFW3zbl",
    "name": "Liza Martinez",
    "group": "board",
    "words": "her last text or call: 08/27/2026",
    "price": "$350",
    "last": "12/04/2026",
    "note": "board stage \"Showed - Didn't Close\" only (since 09/01/2026): demo date NOT proven"
  },
  {
    "id": "RTn2iZDl5bqcV8jGIojH",
    "name": "Ruby Nguyen",
    "group": "board",
    "words": "09/12: needs more time before the commitment",
    "price": "$299",
    "last": "12/08/2026",
    "note": "board stage \"Didn't Close (Follow-Up Messages)\" only (since 09/12/2026): demo date NOT proven"
  },
  {
    "id": "NIlgM5Ji1ZAVdAQcC1l2",
    "name": "Sabrina",
    "group": "board",
    "words": "her last text or call: 10/20/2026",
    "price": "price not on file",
    "last": "12/06/2026",
    "note": "board stage \"Showed - Didn't Close\" only (since 11/19/2026): demo date NOT proven"
  },
  {
    "id": "sIrukSV6HYtn2YRlIHnc",
    "name": "Sam simmons",
    "group": "board",
    "words": "her last text or call: 12/04/2026",
    "price": "price not on file",
    "last": "12/08/2026",
    "note": "board stage \"Showed - Didn't Close\" only (since 12/08/2026): demo date NOT proven"
  },
  {
    "id": "FDigdO11kEUglmpgUNsk",
    "name": "Samra",
    "group": "board",
    "words": "her last text or call: 07/17/2026",
    "price": "price not on file",
    "last": "12/03/2026",
    "note": "board stage \"Didn't Close (Follow-Up Messages)\" only (since 07/18/2026): demo date NOT proven"
  },
  {
    "id": "nXxzbI7ZPRWSGK1nQyeo",
    "name": "T T Baker",
    "group": "board",
    "words": "her last text or call: 08/09/2026",
    "price": "price not on file",
    "last": "11/19/2026",
    "note": "board stage \"Don't have money\" only (since 08/10/2026): demo date NOT proven"
  },
  {
    "id": "VwfJsBZSgXv76bokkmtf",
    "name": "Uniq Mandy",
    "group": "board",
    "words": "06/25: \"I'll make the payment by next week\", then quiet",
    "price": "$300",
    "last": "11/24/2026",
    "note": "board stage \"Didn't Close (Follow-Up Messages)\" only (since 06/11/2026): demo date NOT proven"
  },
  {
    "id": "Vn5MCoScJYTS874U1e6h",
    "name": "Victor Araujo",
    "group": "board",
    "words": "her last text or call: 08/03/2026",
    "price": "price not on file",
    "last": "12/03/2026",
    "note": "board stage \"Don't have money\" only (since 08/06/2026): demo date NOT proven"
  },
  {
    "id": "xDYLwP2Y1JOSKm3o0ref",
    "name": "Vivian",
    "group": "board",
    "words": "her last text or call: 09/15/2026",
    "price": "price not on file",
    "last": "12/05/2026",
    "note": "board stage \"Don't have money\" only (since 09/16/2026): demo date NOT proven"
  },
  {
    "id": "FGAN5jBSRMFcQgfBt2Vi",
    "name": "Windia Charles",
    "group": "board",
    "words": "her last text or call: 06/05/2026",
    "price": "price not on file",
    "last": "11/17/2026",
    "note": "board stage \"Didn't Close (Follow-Up Messages)\" only (since 06/05/2026): demo date NOT proven"
  }
];
