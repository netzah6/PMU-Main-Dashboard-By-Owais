/* Sales board stage details (owner 12/23/2026, INBOX #97): what each stage's follow-up sends, in order, and which AI
   answers if she replies. VIEW ONLY. Texts read live from the GHL automations on 12/23/2026 (Ben): the ones that start on
   the stage, and for booked-call stages the ones that start on the booking. AI map read live by Chloe on 12/23/2026.
   Loaded only when a stage is clicked. Re-read and replace when an automation changes. */
import type { StageKey } from "./board-flow";

export type StageStep = { k: "wait" | "sms" | "email" | "voicemail" | "call" | "move"; t: string; s?: string; br?: string };
/** What one person gets at most: the longest single path (not all paths added up). days = to her last message. */
export type StageSum = { sms: number; email: number; voicemail: number; call: number; days: number; paths: boolean };
export type StageFlow = { name: string; v: number; note?: string; steps: StageStep[]; alt?: boolean }; // alt = she gets only one of these (one per calendar / client type)
export type StageAi = { ai: string | null; what?: string; note?: string };

export const STAGE_TEXTS_READ = "12/23/2026";
export const STAGE_TEXTS: Record<StageKey, StageFlow[]> = {
 "new": [
  {
   "name": "1.1 New Hot Leads [DAY 1]",
   "v": 55,
   "steps": [
    {
     "k": "wait",
     "t": "10 minutes"
    },
    {
     "br": "NO - Call them",
     "k": "email",
     "s": "Congrats, You Just Got A New Booking!",
     "t": "You'll be seeing A LOT of that subject line after our session... So thanks for taking the necessary steps to grow your PMU business, we work with tons of PMU artists like yourself connecting them with more qualified bookings. My name's Nicolas, the founder here at PMU Bookings On Demand. What would be best is connecting you with one of our booking generation specialists, who can map out how many clients you should be seeing based on your market. Here's the link to book that call: Click here to schedule your strategy session We look forward to serving you and your business. Thank you again, Nicolas."
    },
    {
     "br": "NO - Call them",
     "k": "wait",
     "t": "30 seconds"
    },
    {
     "br": "NO - Call them",
     "k": "sms",
     "t": "What's going on [her first name], it's Nicolas from PMU Bookings On Demand"
    },
    {
     "br": "NO - Call them",
     "k": "wait",
     "t": "18 seconds"
    },
    {
     "br": "NO - Call them",
     "k": "sms",
     "t": "Are you free for a quick call soon? I wanted to chat with you about [a few words an AI step writes about her] and see if what we do is a fit based on what you offer"
    },
    {
     "br": "NO - Call them",
     "k": "wait",
     "t": "up to 2 hours for her reply"
    },
    {
     "br": "NO - Call them › if she replies",
     "k": "wait",
     "t": "30 seconds"
    },
    {
     "br": "NO - Call them › if she replies",
     "k": "sms",
     "t": "Excited to connect with you. Go ahead and book your free Discovery Call so we can see if we are a good fit: 👉 https://www.pmu-bookings.com/booking-2-8185"
    },
    {
     "br": "NO - Call them › if she replies",
     "k": "wait",
     "t": "4 hours"
    },
    {
     "br": "NO - Call them › if no reply",
     "k": "sms",
     "t": "You have the capacity to see more PMU clients right?"
    },
    {
     "br": "NO - Call them › if no reply",
     "k": "email",
     "s": "The REAL reason your PMU business isnt growing (shocking)",
     "t": "Hey [her first name], If you’ve ever thought that growing your PMU business was going to be ''easy''... Well, what you’re about to hear might SHOCK you. The statistics show that over 93% of permanent makeup artists can not break past the $100k/month mark. And the reality is the vast majority of those owners can't even consistently do $10k. So why is it that the top 7% continue to grow and the other 93%, for one reason or another, stay stagnant, have one good month, and then go back down the next? Funny thing is it's actually pretty simple - there's one thing that the 7% focus their time and attention on WAY more than anyone else... Booking Acquisition. They understand that without having a way to generate new bookings you can have the best artists, the best equipment, the most beautiful clinic: but none of it matters if you don't have clients sitting in your chair... And I know this after studying the hundreds of studios that have came to me asking for help... The ones that were already crushing it (that just needed a little extra help to reach the next level.) And the ones who had been beating their head against a wall for YEARS trying Facebook Ads, SEO, Groupon, Hosting Events - everything under the sun, and were still missing the mark every single time. Now, I know it’s easier said than done to just 'focus' more on Booking Acquisition. You could get a marketing degree, watch tutorials on YouTube, maybe even pay for a course to learn how to do it yourself. But the way I (like most other business owners) see it, is you either pay with time or you pay with money. Personally for me, I'd rather pay with money to shortcut the time of mistakes, learning, failing, and repeating the process until eventually I see success. And that's why the top 7% choose to just pay us to do it all instead. Because that way they can focus on what they actually want to do: treat clients, and grow their business and spend time with their family. You know what’s the best part? We take care of absolutely everything (even installing an AI agent that will warm up your leads) So If you’d like to learn more and see if you could be the right fit for partnering up with us Schedule a consultation with one of our bookings generation specialists. On the call, you’ll sit down with one of our specialists and we’ll: 1) Understand the potential problems stopping you from growing 2) Show you exactly how our “Bookings Accelerator” is helping our PMU partners generate 5-10 new bookings every single week 3) Confirm whether our program is right for you based on your situation. We can’t wait to see you on the call. Talk soon, Nicolas PMU Bookings On Demand"
    },
    {
     "br": "NO - Call them › if no reply",
     "k": "wait",
     "t": "up to 22 hours for her reply"
    },
    {
     "br": "if no reply › if she replies",
     "k": "wait",
     "t": "18 seconds"
    },
    {
     "br": "if no reply › if she replies",
     "k": "sms",
     "t": "Awesome [her first name]! Are you able to book a quick call already? I didn't get a confirmation yet. https://www.pmu-bookings.com/booking-2-8185"
    },
    {
     "br": "if no reply › if she replies",
     "k": "wait",
     "t": "1 day"
    }
   ],
   "note": "Starts when she fills the survey (not by the stage)."
  }
 ],
 "hot": [
  {
   "name": "Stale 3 Days - 🔥 Hot Leads -> LTN",
   "v": 6,
   "steps": [
    {
     "k": "move",
     "t": "After 3 days with no change she is moved to Long term follow-up. No texts from this stage."
    }
   ]
  }
 ],
 "short": [
  {
   "name": "1.2 Short Term Nurture [DAY 2-7]",
   "v": 20,
   "steps": [
    {
     "k": "sms",
     "t": "[her first name] you reached out a few days back about getting help with generating more qualified PMU bookings, do you still need help with that or have you got something else figured out?"
    },
    {
     "k": "email",
     "s": "Tonni went from $3k/mo to $12k/mo working just 3 days a week in less than 4 months",
     "t": "You opted in [her first name] because you want to grow your pmu business, and you're probably wondering if I can actually do what I say I can do... So let's start with what's possible when you have the right system in place to generate new clients. This is Tonni Petti from Timeless Beauty's When she came to us, she tried a few different agenies and doing around $3k/month taking back to back consultations with low quality clients who always looking for discounts... After helping to restructure her booking system, prices, build her a predictable booking acquisition engine, and training her on our proven sales process, she hit $12k/mo working just 3 days a week. Watch this quick video where she breaks down exactly how she did it. With all respect to Tonni, she's no genius. She just let us do what we do best (the marketing) and followed the roadmap we've made work for HUNDREDS of other PMU artists. So if you want my help doing the same thing, Click Here to Book Your Booking Generation Call Cheers, Nicolas."
    },
    {
     "k": "wait",
     "t": "1 day"
    },
    {
     "k": "sms",
     "t": "You reached out a few days back [her first name] and mentioned that you see [her bookings per week now] and looking to get [the bookings per week she wants]"
    },
    {
     "k": "wait",
     "t": "18 seconds"
    },
    {
     "k": "sms",
     "t": "We've helped hundreds of PMU artists do it as well, want me to shoot some things over you can implement ASAP to help?"
    },
    {
     "k": "email",
     "s": "Maryam just hit her first $20k/month!",
     "t": "In just the past 2 months... Maryam Thomas just scaled up to her first $20k/month with our Bookings Authority System after being stuck at the $6k/month mark for over a year (All within 30 days!) Now you are probably thinking... \"Get outta here! This sounds too good to be true!\" And we hear you on that... That's why we invited Maryam to do a video interview with us so you could hear from her exactly what it takes to scale your PMU business to 6 figures / month... Watch the $6k to $20k/month Client Interview Here Looking from the outside in, Maryam’s constraints were so damn obvious, simply because I'd already solved them with hundreds of other PMU artists in the past. But the hard truth is - you don't know what you don't know - and that's what holds you back the most. So if you want our help scaling to $20k/month in your PMU business, Click Here to Book Your Patient Generation Call See you then, Nicolas"
    },
    {
     "k": "wait",
     "t": "1 day"
    },
    {
     "k": "sms",
     "t": "Do you still want me to break down how we can fill your books with patients that are financially qualified?"
    },
    {
     "k": "wait",
     "t": "24 seconds"
    },
    {
     "k": "sms",
     "t": "Just to give you an example, I just got off a call with Lisa Bee and she mentioned that she’s fully booked two months in advance. https://www.pmu-bookings.com/a-natural-beautie-success-interview"
    },
    {
     "k": "email",
     "s": "Lisa got $25,238 in new clients in 30 days",
     "t": "Her name's Lisa Bee, located out of Atlanta Georgia. After trying two other \"Facebook Ad agencies\" that promised him the world and DID NOT deliver... she was hesitant to give us a shot... However... this time it was different... Her friend Faye was already working with us and getting great results with our methods so she decided to give it a third and final shot to see if Facebook ads could actually work... She figured... \"If my friend is getting great results, maybe the third time's a charm...\" Fast forward to the end of his first month with us and it worked like a charm, just like he had hoped for! Check out the text he sent us going over his collection numbers: Lisa collected $25,238 in cash and another $5,000 in financing in only 30 days with us! The secret is in our proven system to turn generic leads into financially qualified bookings. You see... NO other agency in the world has our proprietary targeting & qualifying and warm up system which uses a proven process to help you turn the leads you get from our online advertising into clients that have no problem paying for your PMU services... Most other agencies out there just send you leads and leave you out there to \"figure it out\"... We give you our PROVEN process that no other agency can offer you to make online advertising actually work and help you get an ROI, If a brand new PMU artist owner who only collected $45k his first YEAR is now collecting $23k/mo, why wouldn't you be able to? So Click Here to Take The First Step Chat then, Nicolas"
    },
    {
     "k": "wait",
     "t": "1 day"
    },
    {
     "k": "sms",
     "t": "[her first name] final text from me about helping you sell more permanent makeup services. [a few words an AI step writes about her] has proven to be very responsive for us in the past, want me to show you some past results?"
    },
    {
     "k": "email",
     "s": "Your hate your leads",
     "t": "We both know [her first name] that leads are bullsh*t... They're just a list of names that waste your time, clog up your calendar with no-shows, and end up being price-shoppers anyway. You don't want more empty inquiries. You want high quality PMU clients. The ones who show up on time, qualified, actually listen to you instead of trying to haggle over price. That's why we built our Pre-Qualified Bookings Pipeline. My team becomes your PMU partner. We do all the shitty work - the marketing, qualification, the warm up process - so you don’t have to. We filter out all the tire-kickers and time-wasters. The only thing you have to do is the final touch to secure the appointment. Take Kelly as an example, She went from 1-2 clients a week to fully booked 2 months in advance within 90 days… And you can check out her 90-day journey here If you're ready to stop buying leads and start buying results, let's have a real conversation about your practice. Book Your Bookings Generation Call - Nicolas"
    },
    {
     "k": "wait",
     "t": "1 day"
    },
    {
     "k": "sms",
     "t": "[her first name] last text from me. I've got a proven system to take PMU business like yours from [her bookings per week now] to [the bookings per week she wants] per week."
    },
    {
     "k": "wait",
     "t": "12 seconds"
    },
    {
     "k": "sms",
     "t": "If you're serious about fixing your constraint, pen us in for a chat ASAP"
    },
    {
     "k": "wait",
     "t": "6 seconds"
    },
    {
     "k": "sms",
     "t": "Here's the link: https://www.pmu-bookings.com/booking-2-8185"
    },
    {
     "k": "email",
     "s": "Your last chance (before your competitor calls)",
     "t": "[her first name], at this point, you know what we do. We fill your calendar with qualified bookings, not bullsh*t leads. So I'm going to be blunt. If you're still dealing with: Wasting hours chasing ghosts who never show up… Posting on social media with no real engagement Hearing \"I need to think about it\" from clients who were never serious in the first place... Riding the revenue rollercoaster of no-shows and inconsistent booking flow... Then this is your final opportunity to fix it. As a policy, we only partner with one PMU artist per area to completely dominate the market. We're finalizing our partner in your city this week. This is your last chance to claim that spot before it goes to one of your competitors. The choice is simple. You can keep gambling on cheap leads and hope for the best, or you can book this call and lock down your area with a proven system that delivers high-value bookings. Lock In My Service Area Your move. - Nicolas P.S. In 30 days, you'll either be treating the best clients in your city, or you'll be watching your competitor do it. Your call."
    },
    {
     "k": "wait",
     "t": "1 day"
    },
    {
     "k": "move",
     "t": "Then she gets the \"Long term follow-up\" texts and emails (see that box)."
    }
   ]
  }
 ],
 "req": [
  {
   "name": "Discovery Call Flow",
   "v": 208,
   "steps": [
    {
     "br": "Normal Program / PPS › Doesn't have discovery tag",
     "k": "email",
     "s": "Appointment Confirmation",
     "t": "Hi [her first name] your appointment is confirmed for [call time, written by an AI step]. We look forward to learn more about your business and how we can help! Meanwhile, check this out: Click Here The PMU Bookings on Demand team."
    },
    {
     "br": "Normal Program / PPS › Doesn't have discovery tag",
     "k": "sms",
     "t": "Hey [her first name]! Your call’s booked for [call time, written by an AI step] ✅ Can’t wait to learn about your business! Just reply “CONFIRM” so I know you’re set 👍"
    },
    {
     "br": "Normal Program / PPS › Doesn't have discovery tag",
     "k": "wait",
     "t": "up to 20 minutes for her reply"
    },
    {
     "br": "if she replies › POSITIVE / Confirm",
     "k": "wait",
     "t": "18 seconds"
    },
    {
     "br": "POSITIVE / Confirm › If doesn't have \"call unconfirmed\" tag",
     "k": "wait",
     "t": "1 minute"
    },
    {
     "br": "If doesn't have \"call unconfirmed\" tag › Text reply (normal)",
     "k": "sms",
     "t": "Awesome [her first name], look forward to connecting with you :)"
    },
    {
     "br": "If doesn't have \"call unconfirmed\" tag › Text reply (normal)",
     "k": "wait",
     "t": "12 seconds"
    },
    {
     "br": "If doesn't have \"call unconfirmed\" tag › Text reply (normal)",
     "k": "sms",
     "t": "In the meantime, see how we fill our clients’ books months in advance without relying on endless posting or discounts. https://www.pmu-bookings.com/success_interviews-3404"
    },
    {
     "br": "If doesn't have \"call unconfirmed\" tag › Text reply (normal)",
     "k": "wait",
     "t": "until 1 day before the call"
    },
    {
     "br": "If doesn't have \"call unconfirmed\" tag › Text reply (normal)",
     "k": "email",
     "s": "Reminder: Discovery call at [call time] tomorrow",
     "t": "Hi [her first name], it's Mary Nicolas’ assistant from PMU Bookings On Demand 😊 Just a reminder that your discovery call [call time, written by an AI step]. We’re going to show you how we can fill up your calendar with at least 3-6 PMU bookings a week. Talk to you then!"
    },
    {
     "br": "If doesn't have \"call unconfirmed\" tag › Text reply (normal)",
     "k": "sms",
     "t": "Hi [her first name], it's Mary Nicolas’ assistant from PMU Bookings On Demand 😊 Just a reminder that your discovery call [call time, written by an AI step]. We’re going to show you how we can fill up your calendar with at least 3-6 PMU bookings a week. Talk to you then!"
    },
    {
     "br": "If doesn't have \"call unconfirmed\" tag › Text reply (normal)",
     "k": "wait",
     "t": "until 2 hours before the call"
    },
    {
     "br": "If doesn't have \"call unconfirmed\" tag › Text reply (normal)",
     "k": "email",
     "s": "Your meeting is in 2 hours!",
     "t": "Hi [her first name], It’s Mary, Nicolas’ assistant. Your discovery call is in 2 hours [call time]. We look forward to helping you get an extra 3-6 PMU bookings a week. Speak soon! 🤗"
    },
    {
     "br": "If doesn't have \"call unconfirmed\" tag › Text reply (normal)",
     "k": "sms",
     "t": "Hi [her first name], It’s Mary, Nicolas’ assistant. Your discovery call is in 2 hours [call time]. We look forward to helping you get an extra 3-6 PMU bookings a week. Speak soon! 🤗"
    },
    {
     "br": "If doesn't have \"call unconfirmed\" tag › Text reply (normal)",
     "k": "wait",
     "t": "until 15 minutes before the call"
    },
    {
     "br": "Text reply (normal) › Old booking",
     "k": "wait",
     "t": "until 1 minute before the call"
    },
    {
     "br": "Text reply (normal) › Old booking",
     "k": "call",
     "t": "Warm transfer call to her phone (1 minute before the call)"
    },
    {
     "br": "Text reply (normal) › Old booking",
     "k": "wait",
     "t": "1 hour"
    },
    {
     "br": "If doesn't have \"call unconfirmed\" tag › Email reply",
     "k": "email",
     "s": "Re: Checking in on our call",
     "t": "Awesome [her first name], look forward to connecting with you :) In the meantime, see how we fill our clients' books months in advance without relying on endless posting or discounts. https://www.pmu-bookings.com/success_interviews-3404"
    },
    {
     "br": "Doesn't have discovery tag › if no reply",
     "k": "sms",
     "t": "Bumping my message above - this is [her first name] right?"
    },
    {
     "br": "Doesn't have discovery tag › if no reply",
     "k": "email",
     "s": "Checking in on our call",
     "t": "[her first name], Just bumping this in your inbox. My last email mentioned that my calendar system will automatically cancel any unconfirmed calls to open up spots for others. I just need a quick 'YES' reply to this email to keep your spot locked in. I've already started mapping out a few ideas for you based on your application and how I can help you solve some of your constraints on our call. Let me know ASAP. Cheers, Nicolas | CEO & Founder at PMU Bookings On Demand."
    },
    {
     "br": "Doesn't have discovery tag › if no reply",
     "k": "wait",
     "t": "up to 4 hours for her reply"
    },
    {
     "br": "if no reply › if no reply",
     "k": "wait",
     "t": "up to 0 seconds for her reply"
    },
    {
     "br": "if no reply › None",
     "k": "sms",
     "t": "Just wanted to check if this was the correct time - Haven't heard back so I assume this was a mistake."
    },
    {
     "br": "if no reply › None",
     "k": "email",
     "s": "Final Notice: Your call with me is about to be cancelled",
     "t": "[her first name], Getting my notes ready for our call [call time, written by an AI step] and I look forward to breaking down your constraints and helping you get to the next level. Wanted to remind you that our calendar system is set to automatically cancel any unconfirmed calls within the next few hours to open the spot for someone else. Can you just reply 'YES' to this email so the system doesn't cancel your call? And as a thank you for being punctual, I'll give you access to a private training from a client of ours charging $1,500 per PMU client consistency. It breaks down everything from their sales process, how they follow up with leads, and how they leverage financing to overcome price objections. You get that for free, just for showing up. So, to recap, on our call you will get: A full diagnosis of your biggest growth constraint. A custom 90-day scaling plan for your PMU business. Private Consultation Mastery training from a 7-figure PMU artist Confirm your call. It'll be the most valuable 30 minutes you spend on your business this quarter. Nicolas | CEO & Founder at PMU Bookings On Demand."
    },
    {
     "br": "if no reply › None",
     "k": "wait",
     "t": "up to 2 hours for her reply"
    },
    {
     "br": "Normal Program / PPS › None",
     "k": "email",
     "s": "Appointment Confirmation",
     "t": "[her first name] I rescheduled our call [call time, written by an AI step]. Meanwhile, check this out: Click Here Nicolas, The PMU Bookings on Demand team."
    },
    {
     "br": "Normal Program / PPS › None",
     "k": "sms",
     "t": "I scheduled our call for [call time, written by an AI step] ✅ Meanwhile, check this out: https://www.pmu-bookings.com/success_interviews-3404 See you soon [her first name]!"
    },
    {
     "br": "Normal Program / PPS › None",
     "k": "wait",
     "t": "2 minutes"
    },
    {
     "br": "Normal Program / PPS / DM's › DM's Discovery Calendar OR Webhook from IG DM's",
     "k": "sms",
     "t": "Hi [her first name]! your appointment is confirmed for [call date and time]. We look forward to learn more about your business and how we can help! In the meantime, please check that: https://www.pmu-bookings.com/success_interviews-8705"
    }
   ],
   "note": "Starts when the call is booked (not by the stage)."
  }
 ],
 "conf": [
  {
   "name": "Discovery Call Flow",
   "v": 208,
   "steps": [
    {
     "br": "Normal Program / PPS › Doesn't have discovery tag",
     "k": "email",
     "s": "Appointment Confirmation",
     "t": "Hi [her first name] your appointment is confirmed for [call time, written by an AI step]. We look forward to learn more about your business and how we can help! Meanwhile, check this out: Click Here The PMU Bookings on Demand team."
    },
    {
     "br": "Normal Program / PPS › Doesn't have discovery tag",
     "k": "sms",
     "t": "Hey [her first name]! Your call’s booked for [call time, written by an AI step] ✅ Can’t wait to learn about your business! Just reply “CONFIRM” so I know you’re set 👍"
    },
    {
     "br": "Normal Program / PPS › Doesn't have discovery tag",
     "k": "wait",
     "t": "up to 20 minutes for her reply"
    },
    {
     "br": "if she replies › POSITIVE / Confirm",
     "k": "wait",
     "t": "18 seconds"
    },
    {
     "br": "POSITIVE / Confirm › If doesn't have \"call unconfirmed\" tag",
     "k": "wait",
     "t": "1 minute"
    },
    {
     "br": "If doesn't have \"call unconfirmed\" tag › Text reply (normal)",
     "k": "sms",
     "t": "Awesome [her first name], look forward to connecting with you :)"
    },
    {
     "br": "If doesn't have \"call unconfirmed\" tag › Text reply (normal)",
     "k": "wait",
     "t": "12 seconds"
    },
    {
     "br": "If doesn't have \"call unconfirmed\" tag › Text reply (normal)",
     "k": "sms",
     "t": "In the meantime, see how we fill our clients’ books months in advance without relying on endless posting or discounts. https://www.pmu-bookings.com/success_interviews-3404"
    },
    {
     "br": "If doesn't have \"call unconfirmed\" tag › Text reply (normal)",
     "k": "wait",
     "t": "until 1 day before the call"
    },
    {
     "br": "If doesn't have \"call unconfirmed\" tag › Text reply (normal)",
     "k": "email",
     "s": "Reminder: Discovery call at [call time] tomorrow",
     "t": "Hi [her first name], it's Mary Nicolas’ assistant from PMU Bookings On Demand 😊 Just a reminder that your discovery call [call time, written by an AI step]. We’re going to show you how we can fill up your calendar with at least 3-6 PMU bookings a week. Talk to you then!"
    },
    {
     "br": "If doesn't have \"call unconfirmed\" tag › Text reply (normal)",
     "k": "sms",
     "t": "Hi [her first name], it's Mary Nicolas’ assistant from PMU Bookings On Demand 😊 Just a reminder that your discovery call [call time, written by an AI step]. We’re going to show you how we can fill up your calendar with at least 3-6 PMU bookings a week. Talk to you then!"
    },
    {
     "br": "If doesn't have \"call unconfirmed\" tag › Text reply (normal)",
     "k": "wait",
     "t": "until 2 hours before the call"
    },
    {
     "br": "If doesn't have \"call unconfirmed\" tag › Text reply (normal)",
     "k": "email",
     "s": "Your meeting is in 2 hours!",
     "t": "Hi [her first name], It’s Mary, Nicolas’ assistant. Your discovery call is in 2 hours [call time]. We look forward to helping you get an extra 3-6 PMU bookings a week. Speak soon! 🤗"
    },
    {
     "br": "If doesn't have \"call unconfirmed\" tag › Text reply (normal)",
     "k": "sms",
     "t": "Hi [her first name], It’s Mary, Nicolas’ assistant. Your discovery call is in 2 hours [call time]. We look forward to helping you get an extra 3-6 PMU bookings a week. Speak soon! 🤗"
    },
    {
     "br": "If doesn't have \"call unconfirmed\" tag › Text reply (normal)",
     "k": "wait",
     "t": "until 15 minutes before the call"
    },
    {
     "br": "Text reply (normal) › Old booking",
     "k": "wait",
     "t": "until 1 minute before the call"
    },
    {
     "br": "Text reply (normal) › Old booking",
     "k": "call",
     "t": "Warm transfer call to her phone (1 minute before the call)"
    },
    {
     "br": "Text reply (normal) › Old booking",
     "k": "wait",
     "t": "1 hour"
    },
    {
     "br": "If doesn't have \"call unconfirmed\" tag › Email reply",
     "k": "email",
     "s": "Re: Checking in on our call",
     "t": "Awesome [her first name], look forward to connecting with you :) In the meantime, see how we fill our clients' books months in advance without relying on endless posting or discounts. https://www.pmu-bookings.com/success_interviews-3404"
    },
    {
     "br": "Doesn't have discovery tag › if no reply",
     "k": "sms",
     "t": "Bumping my message above - this is [her first name] right?"
    },
    {
     "br": "Doesn't have discovery tag › if no reply",
     "k": "email",
     "s": "Checking in on our call",
     "t": "[her first name], Just bumping this in your inbox. My last email mentioned that my calendar system will automatically cancel any unconfirmed calls to open up spots for others. I just need a quick 'YES' reply to this email to keep your spot locked in. I've already started mapping out a few ideas for you based on your application and how I can help you solve some of your constraints on our call. Let me know ASAP. Cheers, Nicolas | CEO & Founder at PMU Bookings On Demand."
    },
    {
     "br": "Doesn't have discovery tag › if no reply",
     "k": "wait",
     "t": "up to 4 hours for her reply"
    },
    {
     "br": "if no reply › if no reply",
     "k": "wait",
     "t": "up to 0 seconds for her reply"
    },
    {
     "br": "if no reply › None",
     "k": "sms",
     "t": "Just wanted to check if this was the correct time - Haven't heard back so I assume this was a mistake."
    },
    {
     "br": "if no reply › None",
     "k": "email",
     "s": "Final Notice: Your call with me is about to be cancelled",
     "t": "[her first name], Getting my notes ready for our call [call time, written by an AI step] and I look forward to breaking down your constraints and helping you get to the next level. Wanted to remind you that our calendar system is set to automatically cancel any unconfirmed calls within the next few hours to open the spot for someone else. Can you just reply 'YES' to this email so the system doesn't cancel your call? And as a thank you for being punctual, I'll give you access to a private training from a client of ours charging $1,500 per PMU client consistency. It breaks down everything from their sales process, how they follow up with leads, and how they leverage financing to overcome price objections. You get that for free, just for showing up. So, to recap, on our call you will get: A full diagnosis of your biggest growth constraint. A custom 90-day scaling plan for your PMU business. Private Consultation Mastery training from a 7-figure PMU artist Confirm your call. It'll be the most valuable 30 minutes you spend on your business this quarter. Nicolas | CEO & Founder at PMU Bookings On Demand."
    },
    {
     "br": "if no reply › None",
     "k": "wait",
     "t": "up to 2 hours for her reply"
    },
    {
     "br": "Normal Program / PPS › None",
     "k": "email",
     "s": "Appointment Confirmation",
     "t": "[her first name] I rescheduled our call [call time, written by an AI step]. Meanwhile, check this out: Click Here Nicolas, The PMU Bookings on Demand team."
    },
    {
     "br": "Normal Program / PPS › None",
     "k": "sms",
     "t": "I scheduled our call for [call time, written by an AI step] ✅ Meanwhile, check this out: https://www.pmu-bookings.com/success_interviews-3404 See you soon [her first name]!"
    },
    {
     "br": "Normal Program / PPS › None",
     "k": "wait",
     "t": "2 minutes"
    },
    {
     "br": "Normal Program / PPS / DM's › DM's Discovery Calendar OR Webhook from IG DM's",
     "k": "sms",
     "t": "Hi [her first name]! your appointment is confirmed for [call date and time]. We look forward to learn more about your business and how we can help! In the meantime, please check that: https://www.pmu-bookings.com/success_interviews-8705"
    }
   ],
   "note": "Starts when the call is booked (not by the stage)."
  }
 ],
 "dconv": [
  {
   "name": "Discovery Didn't Schedule Demo + Email Sequence",
   "v": 7,
   "steps": [
    {
     "k": "wait",
     "t": "3 days"
    },
    {
     "k": "move",
     "t": "Then she gets the \"Short term follow-up\" texts and emails (see that box)."
    }
   ]
  }
 ],
 "dns": [
  {
   "name": "2.3 Discovery & Demo No Show + Sequence - PMU · missed discovery call path",
   "v": 85,
   "steps": [
    {
     "k": "move",
     "t": "Also starts \"2.2 Discovery & Demo Cancelled + Sequence - PMU\" (not shown here)."
    },
    {
     "k": "move",
     "t": "Also starts \"d84c552f-f772-4fb7-8a1a-48dfce1ffdc9\" (not shown here)."
    },
    {
     "k": "wait",
     "t": "5 minutes"
    },
    {
     "k": "voicemail",
     "t": "Voicemail from Nicolas (recorded message)"
    },
    {
     "k": "wait",
     "t": "5 minutes"
    },
    {
     "k": "email",
     "s": "You missed our call",
     "t": "Hey [her first name], My team just texted you to make sure everything was okay. I saw you missed your strategy session with one of my head strategists a few minutes ago. First off, I hope everything is alright. Life happens. That said, I'm extremely protective of my team's time. I hire the best strategists in the game, and they spend time before each call preparing a specific plan based on the info you provided. When someone doesn't show up, it wastes that prep time and takes a valuable spot away from another PMU owner trying to book with us who is ready to scale. Because I believe our process can genuinely help you, I've authorized my team to open up a one-time re-booking link. Click Here to Re-Book Your Strategy Call Just being transparent: this is the only re-booking link I'll send. My policy for a second no-show is permanent removal from our system (I only wanna work with people who will show up for us as they would themselves...) Let's make it happen this time, Nicolas P.S. The plan my strategist builds for you is the same process that's scaled dozens of PMU artists to 6 and 7-figures. It's worth showing up for."
    },
    {
     "k": "sms",
     "t": "[her first name] we had a call scheduled in for earlier but you didn't join, did something come up?"
    },
    {
     "k": "wait",
     "t": "18 seconds"
    },
    {
     "k": "sms",
     "t": "Lmk everythings okay, hoping you just got busy"
    },
    {
     "k": "wait",
     "t": "1 day"
    },
    {
     "k": "email",
     "s": "30 minutes vs. 30 days",
     "t": "Hey [her first name], Yesterday, you missed a 30-minute call with my strategist. It got me thinking about what can happen in 30 days when a PMU artist decides to show up, follow through with our implementation pathway, and commit to the process. Like Jenna for example That clarity is what allowed us to help Jenna (a PMU artist in Texas) go from chasing random leads and relying on referrals… to fully booked weeks and her first $15k month — all without her needing to post daily or worry about no-shows. Watch this quick video where he breaks down exactly how she did it. I'm sending you this not to brag about our clients success. But to show you what happens when you stop guessing and start implementing a proven system. And that 30-minute call is the first step. I can't want this for you more than you want it for yourself. If you ever decide you're ready, Re-book Your Agency Strategy Session Here Nobody can take the next step but you, Nicolas."
    },
    {
     "k": "wait",
     "t": "5 minutes"
    },
    {
     "k": "sms",
     "t": "Heads up that I’ve marked your application as “at capacity” for now. That means I’ll open it up to another PMU artist who’s ready to scale — unless I hear back from you first."
    },
    {
     "k": "wait",
     "t": "2 days"
    },
    {
     "k": "email",
     "s": "Thought you'd find this useful",
     "t": "Hey [her first name], Since we didn’t get a chance to connect, I wanted to send you something valuable anyway. Most PMU artists are stressing over the wrong numbers. They’re fixated on whether their brow service is $250 or $400… worrying that “no one will pay that” or that they’ll “barely make money” on a single client. That’s the single biggest reason so many artists stay stuck. Let me ask you: if you went on a first date and the person proposed right there, how would you react? You’d think they were crazy. Yet, that’s exactly what happens when an artist expects someone who’s never heard of them to instantly book a $600 service from one random Instagram post. Sure, it might work with referrals or friends — but it will never build a predictable, scalable business. The only metric the pros actually track is the CAC to LTGP ratio. ✅ CAC: Cost to Acquire a Client. ✅ LTGP: Lifetime Gross Profit per client. The most successful artists we work with don’t panic about breaking even on the first booking. Why? Because they know that even if they spent $100–$200 on ads to acquire a new brow client, that client is worth $1,000+ over time (touch-ups, referrals, lips, eyeliner, etc.). They’re not trying to “marry” their leads on the first date. They’re focused on building a machine that turns small upfront investments into steady, profitable growth on the backend. This is the formula. This is the game. I break it all down in this short video — and it’s probably the most important lesson you’ll learn about scaling your PMU business this year: > Watch the full, unfiltered breakdown here Watch the full, unfiltered breakdown here If you want to stop guessing and start building a predictable booking system that actually works by the numbers, you know where to find me. Cheers, Nicolas P.S. If you want to take up our offer for a free marketing audit call with our strategist, book it here"
    },
    {
     "k": "sms",
     "t": "[her first name] check your email, sent you something that I know will help you out - Nicolas"
    },
    {
     "k": "wait",
     "t": "2 days"
    },
    {
     "k": "email",
     "s": "2 paths to get to scale your PMU business (explained)",
     "t": "Hey [her first name], A couple of days ago, I sent you the formula that unlocks PMU growth: the CAC to LTGP ratio. That formula isn’t just a tip — it’s a fundamental choice about how you want to run your business. It puts you at a fork in the road. Path A: You can keep focusing only on the “front end.” Stressing over whether people will pay $300 or $500 for brows, relying on referrals, and hoping your next Instagram post fills your calendar. You’ll stay on the revenue rollercoaster — booked one month, quite the next — always guessing where the next client will come from. Path B: Build a Predictable Booking Machine. Partner with someone who helps you install a system that runs on the right numbers. A system that works whether you only offer brows or you also offer lips, eyeliner, and touch-ups. Because either way — when you can confidently acquire new clients at break-even on the first booking, you’re creating steady momentum that compounds into real growth. I can’t choose the path for you. My job is just to show you that both exist. This will be my last email in this sequence. I’m not going to chase you. When you’re ready to stop guessing and start building a real client acquisition system, book a call. Keep in mind — we only work with one PMU artist per area, so I’d strongly advise you grab your spot before another artist in [her area] does. > Book Your PMU Strategy Call Here Book Your PMU Strategy Call Here – Nicolas"
    },
    {
     "k": "wait",
     "t": "1 day"
    },
    {
     "k": "move",
     "t": "Then she gets the \"Long term follow-up\" texts and emails (see that box)."
    }
   ]
  }
 ],
 "mns": [
  {
   "name": "2.3 Discovery & Demo No Show + Sequence - PMU · missed demo path",
   "v": 85,
   "steps": [
    {
     "k": "wait",
     "t": "5 minutes"
    },
    {
     "k": "move",
     "t": "Also starts \"2.2 Discovery & Demo Cancelled + Sequence - PMU\" (not shown here)."
    },
    {
     "k": "move",
     "t": "Also starts \"d84c552f-f772-4fb7-8a1a-48dfce1ffdc9\" (not shown here)."
    },
    {
     "k": "wait",
     "t": "5 minutes"
    },
    {
     "k": "voicemail",
     "t": "Voicemail from Nicolas (recorded message)"
    },
    {
     "k": "wait",
     "t": "5 minutes"
    },
    {
     "k": "email",
     "s": "You missed our call",
     "t": "Hey [her first name], My team just texted you to make sure everything was okay. I saw you missed your strategy session with one of my head strategists a few minutes ago. First off, I hope everything is alright. Life happens. That said, I'm extremely protective of my team's time. I hire the best strategists in the game, and they spend time before each call preparing a specific plan based on the info you provided. When someone doesn't show up, it wastes that prep time and takes a valuable spot away from another PMU owner trying to book with us who is ready to scale. Because I believe our process can genuinely help you, I've authorized my team to open up a one-time re-booking link. Click Here to Re-Book Your Strategy Call Just being transparent: this is the only re-booking link I'll send. My policy for a second no-show is permanent removal from our system (I only wanna work with people who will show up for us as they would themselves...) Let's make it happen this time, Nicolas P.S. The plan my strategist builds for you is the same process that's scaled dozens of PMU artists to 6 and 7-figures. It's worth showing up for."
    },
    {
     "k": "sms",
     "t": "[her first name] we had a call scheduled in for earlier but you didn't join, did something come up?"
    },
    {
     "k": "wait",
     "t": "18 seconds"
    },
    {
     "k": "sms",
     "t": "Lmk everythings okay, hoping you just got busy"
    },
    {
     "k": "wait",
     "t": "1 day"
    },
    {
     "k": "email",
     "s": "30 minutes vs. 30 days",
     "t": "Hey [her first name], Yesterday, you missed a 30-minute call with my strategist. It got me thinking about what can happen in 30 days when a PMU artist decides to show up, follow through with our implementation pathway, and commit to the process. Like Jenna for example That clarity is what allowed us to help Jenna (a PMU artist in Texas) go from chasing random leads and relying on referrals… to fully booked weeks and her first $15k month — all without her needing to post daily or worry about no-shows. Watch this quick video where he breaks down exactly how she did it. I'm sending you this not to brag about our clients success. But to show you what happens when you stop guessing and start implementing a proven system. And that 30-minute call is the first step. I can't want this for you more than you want it for yourself. If you ever decide you're ready, Re-book Your Agency Strategy Session Here Nobody can take the next step but you, Nicolas."
    },
    {
     "k": "wait",
     "t": "5 minutes"
    },
    {
     "k": "sms",
     "t": "Heads up that I’ve marked your application as “at capacity” for now. That means I’ll open it up to another PMU artist who’s ready to scale — unless I hear back from you first."
    },
    {
     "k": "wait",
     "t": "2 days"
    },
    {
     "k": "email",
     "s": "Thought you'd find this useful",
     "t": "Hey [her first name], Since we didn’t get a chance to connect, I wanted to send you something valuable anyway. Most PMU artists are stressing over the wrong numbers. They’re fixated on whether their brow service is $250 or $400… worrying that “no one will pay that” or that they’ll “barely make money” on a single client. That’s the single biggest reason so many artists stay stuck. Let me ask you: if you went on a first date and the person proposed right there, how would you react? You’d think they were crazy. Yet, that’s exactly what happens when an artist expects someone who’s never heard of them to instantly book a $600 service from one random Instagram post. Sure, it might work with referrals or friends — but it will never build a predictable, scalable business. The only metric the pros actually track is the CAC to LTGP ratio. ✅ CAC: Cost to Acquire a Client. ✅ LTGP: Lifetime Gross Profit per client. The most successful artists we work with don’t panic about breaking even on the first booking. Why? Because they know that even if they spent $100–$200 on ads to acquire a new brow client, that client is worth $1,000+ over time (touch-ups, referrals, lips, eyeliner, etc.). They’re not trying to “marry” their leads on the first date. They’re focused on building a machine that turns small upfront investments into steady, profitable growth on the backend. This is the formula. This is the game. I break it all down in this short video — and it’s probably the most important lesson you’ll learn about scaling your PMU business this year: > Watch the full, unfiltered breakdown here Watch the full, unfiltered breakdown here If you want to stop guessing and start building a predictable booking system that actually works by the numbers, you know where to find me. Cheers, Nicolas P.S. If you want to take up our offer for a free marketing audit call with our strategist, book it here"
    },
    {
     "k": "sms",
     "t": "[her first name] check your email, sent you something that I know will help you out - Nicolas"
    },
    {
     "k": "wait",
     "t": "2 days"
    },
    {
     "k": "email",
     "s": "2 paths to get to scale your PMU business (explained)",
     "t": "Hey [her first name], A couple of days ago, I sent you the formula that unlocks PMU growth: the CAC to LTGP ratio. That formula isn’t just a tip — it’s a fundamental choice about how you want to run your business. It puts you at a fork in the road. Path A: You can keep focusing only on the “front end.” Stressing over whether people will pay $300 or $500 for brows, relying on referrals, and hoping your next Instagram post fills your calendar. You’ll stay on the revenue rollercoaster — booked one month, quite the next — always guessing where the next client will come from. Path B: Build a Predictable Booking Machine. Partner with someone who helps you install a system that runs on the right numbers. A system that works whether you only offer brows or you also offer lips, eyeliner, and touch-ups. Because either way — when you can confidently acquire new clients at break-even on the first booking, you’re creating steady momentum that compounds into real growth. I can’t choose the path for you. My job is just to show you that both exist. This will be my last email in this sequence. I’m not going to chase you. When you’re ready to stop guessing and start building a real client acquisition system, book a call. Keep in mind — we only work with one PMU artist per area, so I’d strongly advise you grab your spot before another artist in [her area] does. > Book Your PMU Strategy Call Here Book Your PMU Strategy Call Here – Nicolas"
    },
    {
     "k": "wait",
     "t": "1 day"
    },
    {
     "k": "move",
     "t": "Then she gets the \"Long term follow-up\" texts and emails (see that box)."
    }
   ]
  }
 ],
 "dcan": [
  {
   "name": "2.2 Discovery & Demo Cancelled + Sequence - PMU · cancelled discovery call path",
   "v": 37,
   "steps": [
    {
     "br": "Cancelled & Doesn't include \"Discovery Cancelled\"",
     "k": "wait",
     "t": "12 seconds"
    },
    {
     "br": "Cancelled & Doesn't include \"Discovery Cancelled\"",
     "k": "move",
     "t": "Also starts \"2.3 Discovery & Demo No Show + Sequence - PMU\" (not shown here)."
    },
    {
     "br": "Cancelled & Doesn't include \"Discovery Cancelled\"",
     "k": "wait",
     "t": "5 minutes"
    },
    {
     "br": "Cancelled & Doesn't include \"Discovery Cancelled\"",
     "k": "email",
     "s": "Saw you cancelled - was this a mistake?",
     "t": "Hey [her first name], Saw you cancelled the call. My team just sent you a quick text asking if you cancelled because you already solved the problem of getting consistent PMU bookings. If so, genuinely, congrats. You're one of the few who figures it out alone. But my gut tells me that's probably not the case. My gut tells me you cancelled because getting on a call felt too real. It meant you'd have to actually confront the problems in your business instead of just clicking on ads about them. That call was your chance to get a proven plan from someone who has already solved the exact problems you're facing. For free. I can't want this for you more than you want it for yourself. If you decide you're actually serious about scaling and not just \"learning,\" here's the link to re-book. > Re-Book Your Strategy Call Here Re-Book Your Strategy Call Here If not, I wish you the best and we'll move onto another PMU artist in the [her area] area in the next 24 hours. Your move. Nicolas"
    },
    {
     "br": "Cancelled & Doesn't include \"Discovery Cancelled\"",
     "k": "sms",
     "t": "Hey [her first name] it's Nicolas from PMU Bookings On Demand, we had a call penned in to chat about growing your PMU business and I just saw you cancelled it."
    },
    {
     "br": "Cancelled & Doesn't include \"Discovery Cancelled\"",
     "k": "wait",
     "t": "18 seconds"
    },
    {
     "br": "Cancelled & Doesn't include \"Discovery Cancelled\"",
     "k": "sms",
     "t": "Was that a mistake or have you alreay found a way to get fully booked?"
    },
    {
     "br": "Cancelled & Doesn't include \"Discovery Cancelled\"",
     "k": "wait",
     "t": "1 day"
    },
    {
     "br": "Cancelled & Doesn't include \"Discovery Cancelled\"",
     "k": "email",
     "s": "Quick thought on your cancelled call",
     "t": "Hey [her first name], Saw you cancelled the call with me yesterday. Honestly, no judgment here — I’ve seen this happen before. When you’re juggling clients, family, and trying to keep your schedule full without burning out on Instagram posts or Groupon, the idea of adding “a new marketing plan” to your plate can feel overwhelming. But here’s the truth: the artists who feel the most overwhelmed are usually the ones who need a real system the most. And the ones who finally take the call are the ones who find the clarity to escape the chaos. That clarity is what allowed us to help Jessica (a PMU artist in Texas) go from chasing random leads and relying on referrals… to fully booked weeks and her first $15k month — all without her needing to post daily or worry about no-shows. I just wanted to share that, because I know how tough it is being in the trenches alone. Sometimes it feels easier to stay in the chaos you know than to explore a solution that could change everything. If you ever decide you want a partner to map things out with, you know where to find me. Talk soon, Nicolas P.S. If this was just a scheduling mistake (which it might’ve been), and you’re ready to get clarity on your bookings, you can re-book your no-obligation call here: 👉 [ Re-Book Your Call Here ]"
    },
    {
     "br": "Cancelled & Doesn't include \"Discovery Cancelled\"",
     "k": "sms",
     "t": "[her first name], did you mean to cancel our call yesterday? If you can let me know ASAP as we just had another PMU artist in [her area] reach out, and we only work with one artist per area."
    },
    {
     "br": "Cancelled & Doesn't include \"Discovery Cancelled\"",
     "k": "wait",
     "t": "2 days"
    },
    {
     "br": "Cancelled & Doesn't include \"Discovery Cancelled\"",
     "k": "email",
     "s": "Thought you'd find this useful",
     "t": "Hey [her first name], Since we didn’t get a chance to connect, I wanted to send you something valuable anyway. Most PMU artists are stressing over the wrong numbers. They’re fixated on whether their brow service is $250 or $400… worrying that “no one will pay that” or that they’ll “barely make money” on a single client. That’s the single biggest reason so many artists stay stuck. Let me ask you: if you went on a first date and the person proposed right there, how would you react? You’d think they were crazy. Yet, that’s exactly what happens when an artist expects someone who’s never heard of them to instantly book a $600 service from one random Instagram post. Sure, it might work with referrals or friends — but it will never build a predictable, scalable business. The only metric the pros actually track is the CAC to LTGP ratio. ✅ CAC: Cost to Acquire a Client. ✅ LTGP: Lifetime Gross Profit per client. The most successful artists we work with don’t panic about breaking even on the first booking. Why? Because they know that even if they spent $100–$200 on ads to acquire a new brow client, that client is worth $1,000+ over time (touch-ups, referrals, lips, eyeliner, etc.). They’re not trying to “marry” their leads on the first date. They’re focused on building a machine that turns small upfront investments into steady, profitable growth on the backend. This is the formula. This is the game. I break it all down in this short video — and it’s probably the most important lesson you’ll learn about scaling your PMU business this year: 👉 [ Watch the full breakdown here ] If you want to stop guessing and start building a predictable booking system that actually works by the numbers, you know where to find me. Cheers, Nicolas P.S. If you want to grab a free strategy session with our team, here’s the link to book: 👉 [ Book Your Free Call Here ]"
    },
    {
     "br": "Cancelled & Doesn't include \"Discovery Cancelled\"",
     "k": "sms",
     "t": "[her first name] check your email, sent you something that I know will help you out - Nicolas"
    },
    {
     "br": "Cancelled & Doesn't include \"Discovery Cancelled\"",
     "k": "wait",
     "t": "2 days"
    },
    {
     "br": "Cancelled & Doesn't include \"Discovery Cancelled\"",
     "k": "email",
     "s": "2 paths to get to scale your PMU business (explained)",
     "t": "Hey [her first name], A couple of days ago, I sent you the formula that unlocks PMU growth: the CAC to LTGP ratio. That formula isn’t just a tip — it’s a fundamental choice about how you want to run your business. It puts you at a fork in the road. Path A: You can keep focusing only on the “front end.” Stressing over whether people will pay $300 or $500 for brows, relying on referrals, and hoping your next Instagram post fills your calendar. You’ll stay on the revenue rollercoaster — booked one month, quiet the next — always guessing where the next client will come from. Path B: Build a Predictable Booking Machine. Partner with someone who helps you install a system that runs on the right numbers. A system that works whether you only offer brows or you also offer lips, eyeliner, and touch-ups. Because either way — when you can confidently acquire new clients at break-even on the first booking, you’re creating steady momentum that compounds into real growth. I can’t choose the path for you. My job is just to show you that both exist. This will be my last email in this sequence. I’m not going to chase you. When you’re ready to stop guessing and start building a real client acquisition system, book a call. Keep in mind — we only work with one PMU artist per area, so I’d strongly advise you grab your spot before another artist in [her area] does. 👉 [ Book Your PMU Strategy Call Here ] – Nicolas"
    },
    {
     "br": "Cancelled & Doesn't include \"Discovery Cancelled\"",
     "k": "wait",
     "t": "1 day"
    },
    {
     "br": "Cancelled & Doesn't include \"Discovery Cancelled\"",
     "k": "move",
     "t": "Then she gets the \"Long term follow-up\" texts and emails (see that box)."
    }
   ]
  }
 ],
 "mcan": [
  {
   "name": "2.2 Discovery & Demo Cancelled + Sequence - PMU · cancelled demo path",
   "v": 37,
   "steps": [
    {
     "br": "Cancelled & Doesn't include \"Demo Cancelled\"",
     "k": "wait",
     "t": "5 minutes"
    },
    {
     "br": "Cancelled & Doesn't include \"Demo Cancelled\"",
     "k": "move",
     "t": "Also starts \"2.3 Discovery & Demo No Show + Sequence - PMU\" (not shown here)."
    },
    {
     "br": "Cancelled & Doesn't include \"Demo Cancelled\"",
     "k": "wait",
     "t": "5 minutes"
    },
    {
     "br": "Cancelled & Doesn't include \"Demo Cancelled\"",
     "k": "email",
     "s": "Saw you cancelled - was this a mistake?",
     "t": "Hey [her first name], Saw you cancelled the call. My team just sent you a quick text asking if you cancelled because you already solved the problem of getting consistent PMU bookings. If so, genuinely, congrats. You're one of the few who figures it out alone. But my gut tells me that's probably not the case. My gut tells me you cancelled because getting on a call felt too real. It meant you'd have to actually confront the problems in your business instead of just clicking on ads about them. That call was your chance to get a proven plan from someone who has already solved the exact problems you're facing. For free. I can't want this for you more than you want it for yourself. If you decide you're actually serious about scaling and not just \"learning,\" here's the link to re-book. > Re-Book Your Strategy Call Here Re-Book Your Strategy Call Here If not, I wish you the best and we'll move onto another PMU artist in the [her area] area in the next 24 hours. Your move. Nicolas"
    },
    {
     "br": "Cancelled & Doesn't include \"Demo Cancelled\"",
     "k": "sms",
     "t": "Hey [her first name] it's Nicolas from PMU Bookings On Demand, we had a call penned in to chat about growing your PMU business and I just saw you cancelled it."
    },
    {
     "br": "Cancelled & Doesn't include \"Demo Cancelled\"",
     "k": "wait",
     "t": "18 seconds"
    },
    {
     "br": "Cancelled & Doesn't include \"Demo Cancelled\"",
     "k": "sms",
     "t": "Was that a mistake or have you alreay found a way to get fully booked?"
    },
    {
     "br": "Cancelled & Doesn't include \"Demo Cancelled\"",
     "k": "wait",
     "t": "1 day"
    },
    {
     "br": "Cancelled & Doesn't include \"Demo Cancelled\"",
     "k": "email",
     "s": "Quick thought on your cancelled call",
     "t": "Hey [her first name], Saw you cancelled the call with me yesterday. Honestly, no judgment here — I’ve seen this happen before. When you’re juggling clients, family, and trying to keep your schedule full without burning out on Instagram posts or Groupon, the idea of adding “a new marketing plan” to your plate can feel overwhelming. But here’s the truth: the artists who feel the most overwhelmed are usually the ones who need a real system the most. And the ones who finally take the call are the ones who find the clarity to escape the chaos. That clarity is what allowed us to help Jessica (a PMU artist in Texas) go from chasing random leads and relying on referrals… to fully booked weeks and her first $15k month — all without her needing to post daily or worry about no-shows. I just wanted to share that, because I know how tough it is being in the trenches alone. Sometimes it feels easier to stay in the chaos you know than to explore a solution that could change everything. If you ever decide you want a partner to map things out with, you know where to find me. Talk soon, Nicolas P.S. If this was just a scheduling mistake (which it might’ve been), and you’re ready to get clarity on your bookings, you can re-book your no-obligation call here: 👉 [ Re-Book Your Call Here ]"
    },
    {
     "br": "Cancelled & Doesn't include \"Demo Cancelled\"",
     "k": "sms",
     "t": "[her first name], did you mean to cancel our call yesterday? If you can let me know ASAP as we just had another PMU artist in [her area] reach out, and we only work with one artist per area."
    },
    {
     "br": "Cancelled & Doesn't include \"Demo Cancelled\"",
     "k": "wait",
     "t": "2 days"
    },
    {
     "br": "Cancelled & Doesn't include \"Demo Cancelled\"",
     "k": "email",
     "s": "Thought you'd find this useful",
     "t": "Hey [her first name], Since we didn’t get a chance to connect, I wanted to send you something valuable anyway. Most PMU artists are stressing over the wrong numbers. They’re fixated on whether their brow service is $250 or $400… worrying that “no one will pay that” or that they’ll “barely make money” on a single client. That’s the single biggest reason so many artists stay stuck. Let me ask you: if you went on a first date and the person proposed right there, how would you react? You’d think they were crazy. Yet, that’s exactly what happens when an artist expects someone who’s never heard of them to instantly book a $600 service from one random Instagram post. Sure, it might work with referrals or friends — but it will never build a predictable, scalable business. The only metric the pros actually track is the CAC to LTGP ratio. ✅ CAC: Cost to Acquire a Client. ✅ LTGP: Lifetime Gross Profit per client. The most successful artists we work with don’t panic about breaking even on the first booking. Why? Because they know that even if they spent $100–$200 on ads to acquire a new brow client, that client is worth $1,000+ over time (touch-ups, referrals, lips, eyeliner, etc.). They’re not trying to “marry” their leads on the first date. They’re focused on building a machine that turns small upfront investments into steady, profitable growth on the backend. This is the formula. This is the game. I break it all down in this short video — and it’s probably the most important lesson you’ll learn about scaling your PMU business this year: 👉 [ Watch the full breakdown here ] If you want to stop guessing and start building a predictable booking system that actually works by the numbers, you know where to find me. Cheers, Nicolas P.S. If you want to grab a free strategy session with our team, here’s the link to book: 👉 [ Book Your Free Call Here ]"
    },
    {
     "br": "Cancelled & Doesn't include \"Demo Cancelled\"",
     "k": "sms",
     "t": "[her first name] check your email, sent you something that I know will help you out - Nicolas"
    },
    {
     "br": "Cancelled & Doesn't include \"Demo Cancelled\"",
     "k": "wait",
     "t": "2 days"
    },
    {
     "br": "Cancelled & Doesn't include \"Demo Cancelled\"",
     "k": "email",
     "s": "2 paths to get to scale your PMU business (explained)",
     "t": "Hey [her first name], A couple of days ago, I sent you the formula that unlocks PMU growth: the CAC to LTGP ratio. That formula isn’t just a tip — it’s a fundamental choice about how you want to run your business. It puts you at a fork in the road. Path A: You can keep focusing only on the “front end.” Stressing over whether people will pay $300 or $500 for brows, relying on referrals, and hoping your next Instagram post fills your calendar. You’ll stay on the revenue rollercoaster — booked one month, quiet the next — always guessing where the next client will come from. Path B: Build a Predictable Booking Machine. Partner with someone who helps you install a system that runs on the right numbers. A system that works whether you only offer brows or you also offer lips, eyeliner, and touch-ups. Because either way — when you can confidently acquire new clients at break-even on the first booking, you’re creating steady momentum that compounds into real growth. I can’t choose the path for you. My job is just to show you that both exist. This will be my last email in this sequence. I’m not going to chase you. When you’re ready to stop guessing and start building a real client acquisition system, book a call. Keep in mind — we only work with one PMU artist per area, so I’d strongly advise you grab your spot before another artist in [her area] does. 👉 [ Book Your PMU Strategy Call Here ] – Nicolas"
    },
    {
     "br": "Cancelled & Doesn't include \"Demo Cancelled\"",
     "k": "wait",
     "t": "1 day"
    },
    {
     "br": "Cancelled & Doesn't include \"Demo Cancelled\"",
     "k": "move",
     "t": "Then she gets the \"Long term follow-up\" texts and emails (see that box)."
    }
   ]
  }
 ],
 "demo": [
  {
   "name": "Demo call flow",
   "v": 95,
   "steps": [
    {
     "k": "sms",
     "t": "[her first name], it was a pleasure chatting with you! Looking forward to our PMU bookings generation call [call time, written by an AI step]. I’ll walk you through how we attract PMU opportunities and help turn them into [her goal]. ✔ We’ll meet on Zoom ✔ Make sure you’re on a computer/tablet Meantime, check out some inspiring stories from artists who have used this system: 👉 https://www.pmu-bookings.com/success_interviews-3404 Excited to connect, [the sender's first name] 🙌"
    },
    {
     "k": "email",
     "s": "PMU Bookings Generation Call Confirmation",
     "t": "[her first name], it was a pleasure chatting with you! I’m looking forward to our PMU bookings generation call [call time, written by an AI step]. I’ll walk you through how we attract PMU opportunities and help turn them into [her goal]. Here’s what to know: ✔ We’ll meet on Zoom ✔ Make sure you’re on a computer/tablet In the meantime, check this out: 👉 Inspiring stories from artists who have used this system Excited to connect, [the sender's first name] 🙌"
    },
    {
     "k": "move",
     "t": "Also starts \"2.1 Hammer Them Strategy - Email Sequence Pre-Call\" (not shown here)."
    },
    {
     "k": "wait",
     "t": "until 1 day before the call"
    },
    {
     "k": "email",
     "s": "Reminder: PMU Bookings Generation Call Confirmation at [call time, written by an AI step]",
     "t": "Hi [her first name], it's Mary [the sender's first name]' assistant 😊 One more day until your PMU bookings generation call with PMU bookings on demand [call time, written by an AI step]. Hope you’re looking forward to it as much as we do! 🤩 We’re going to show you our unique PMU system works, how we generate new opportunities daily and turn them into [her goal]. A few notes to ensure you get the maximum value from the call: ✔ The call will be held on Zoom ✔ Make sure you’re on a computer/tablet Your meeting link: [Zoom link] Mary ❤"
    },
    {
     "k": "sms",
     "t": "Hi [her first name], it's Mary [the sender's first name]' assistant 😊 A friendly reminder for your PMU bookings generation call at [call time, written by an AI step]. In this call I'm going to show you how we generate opportunities with our unique system and turn them into extra [her goal]. I sent you the Zoom link to your email, Mary ❤️"
    },
    {
     "k": "wait",
     "t": "until 1 hour before the call"
    },
    {
     "k": "email",
     "s": "[her goal] start in 1 hour! PMU Bookings Generation Call",
     "t": "Your PMU bookings generation call call on how to get more bookings a week will start in 1 hour! Hope you’re looking forward to it as much as we are! 🤩 ✔ The call will be held on Zoom ✔ Make sure you’re on a computer/tablet We're looking forward to help you get another [her goal], speak soon! 🤗 Your meeting link: [Zoom link] Mary ❤"
    },
    {
     "k": "sms",
     "t": "Hi [her first name], It's Mary [the sender's first name]' assistant! Your PMU bookings generation call is in 1 hour. Hope you’re looking forward to it as much as we are! We're looking forward to help you get another [her goal], speak soon! 🤗 Please check your email for the Zoom meeting link"
    },
    {
     "k": "wait",
     "t": "2 minutes"
    },
    {
     "k": "sms",
     "t": "[her first name], did you get the Zoom link? Sometimes it goes to spam folder, don't forget to join from a or computer/tablet please."
    }
   ],
   "note": "Starts when the call is booked (not by the stage). Demo calendar.",
   "alt": true
  },
  {
   "name": "Demo call flow - Reschedule",
   "v": 25,
   "steps": [
    {
     "k": "sms",
     "t": "[her first name], your demo call confirmed on [call date and time]. ✔ The call will be held on Zoom ✔ Make sure you’re on a computer Meanwhile, check this out: https://www.pmu-bookings.com/success_interviews-3404 I'm excited, [the sender's first name]!"
    },
    {
     "k": "email",
     "s": "Appointment Confirmation",
     "t": "[her first name], your demo call confirmed on [call date and time]. In this call, I'm going to show you our unique system, how we generate opportunities and simply turn them into [her goal]. Few notes to make sure you get maximum value of the call: ✔ The call will be held on Zoom ✔ Make sure you’re on a computer Meanwhile, check this out: Click Here [the sender's first name]!"
    },
    {
     "k": "wait",
     "t": "until 1 day before the call"
    },
    {
     "k": "email",
     "s": "Reminder: Demo call at [call time] tomorrow",
     "t": "Hi [her first name], it's Mary [the sender's first name]'s assistant 😊 One more day until your demo call with PMU bookings on demand on [call date and time]. We're going to show you our unique PMU system works, how we generate new opportunities daily and turn them into [her goal]. Here are a few notes to ensure you get the maximum value from the call: ✔ The call will be held on Zoom ✔ Make sure you're on a computer Your meeting link: [Zoom link] Mary ❤"
    },
    {
     "k": "sms",
     "t": "Hi [her first name], a friendly reminder for your demo call at [call time] tomorrow. I will send you tomorrow the Zoom link to your email, Mary ❤️"
    },
    {
     "k": "wait",
     "t": "until 1 hour before the call"
    },
    {
     "k": "email",
     "s": "PMU Bookings a demo call start in 1 hour!",
     "t": "Your demo call on how to get 3-6 bookings a week will start in 1 hour! [call time] ✔ The call will be held on Zoom ✔ Make sure you're on a computer We're looking forward to help you get another [her goal], speak soon! 🤗 Your meeting link: [Zoom link] Mary ❤"
    },
    {
     "k": "sms",
     "t": "Hi [her first name], It's Mary [the sender's first name]' assistant! Your demo call is in 1 hour [call time] Hope you’re looking forward to it as much as we do! We're forward to help you get another [her goal], speak soon! 🤗 Please check your email for the Zoom meeting link"
    },
    {
     "k": "wait",
     "t": "3 minutes"
    },
    {
     "k": "sms",
     "t": "[her first name], did you get the Zoom link? Don't forget to join from a laptop or desktop please."
    }
   ],
   "note": "Starts when the call is booked (not by the stage). Rebooked-demo calendar.",
   "alt": true
  }
 ],
 "sdc": [
  {
   "name": "Demo Didn't close stage -> Webhook - Updated",
   "v": 9,
   "steps": [
    {
     "k": "wait",
     "t": "24.1 hours"
    },
    {
     "k": "email",
     "s": "Dominate A New PMU Market📈💥",
     "t": "As a permanent makeup artist, you have a unique skill set and passion for helping people feel their best, but running a successful business is no easy 🤯 You may find yourself struggling with things like finding time to speak with leads 📞, feeling uncomfortable asking for deposits 💰, or competing with other artists and feeling pressure to discount services. That's where we come in. We're a team of marketing experts 🚀 and we specialise in helping permanent makeup artists just like you 💁 ♀️ We know the struggles and we have the tools and strategies to overcome them 🛠️ We're so confident in our ability to get results for you that we're offering 30 bookings in 90 days or we'll work for free 💯... We'll take care of the marketing, lead generation and all the techy parts so you can focus 100% on doing what you love, using proven tactics to get you in front of more potential clients 🎯, nurturing and making them being excited to meet you 🤩 We'll also provide you with the tools and support you need to close the sale and turn those leads into paying customers 💰💵 And the best part? We have an exclusivity policy and can work with only 1 artist per area, why? because we want the success of our artists, this is a PARTNERSHIP 🤝 If you're ready to take your permanent makeup business to the next level 🚀, click the link below to schedule a call and let's get started 🙌 🔒 Insider Secrets Revealed: Candid Interviews with Satisfied Clients of a Talented Permanent Makeup Artist Nicolas ❤️"
    },
    {
     "k": "wait",
     "t": "2 days"
    },
    {
     "k": "email",
     "s": "The #1 reason PMU artists struggle to get bookings (and how to fix it)",
     "t": "Hey [her first name] 👋 As a permanent makeup artist, you know that attracting new clients is key to the success of your business 💰 But for many artists, getting bookings can be a challenge 😔 There's one major reason why this happens: they're not visible to their target audience 👀 Think about it... If potential clients don't know you exist, they can't book with you. It's as simple as that. That's why we use a variety of tactics to get you in front of the right people at the right time 🎯 But we don't just stop there... 🟢 We also help to convert those leads into paying customers 💵 by providing you with the tools and support you need to close the sale 🤝. This includes scripts for handling objections, building a personal connection with the clients and training on how to ask for the deposit with confidence right ON THE SPOT 💪 And a smart AI robot that engages with the leads and makes them excited before they meet you! 🤖💬 If you're ready to finally start getting the bookings you deserve 🚀, reply to this email and let's get started. Remember, we guarantee 30 paid clients that will SHOW UP in 90 days or we will work for free so you have nothing to lose. Feel free to chat with me here or just book a 5-10 minutes quick call in the link below, Nicolas! 😊 📢🔒 Unlock Exclusive Insights: Hear Directly from Thrilled Clients of an Amazing Permanent Makeup Artist!"
    },
    {
     "k": "wait",
     "t": "3.6 hours"
    },
    {
     "k": "email",
     "s": "How to stand out in a crowded market? 🐑",
     "t": "Hey [her first name], As a permanent makeup artist, you know how crowded and competitive the market can be 🐑 It can be tough to stand out from the pack and attract the right clients. Differentiating your business and position yourself as the go-to expert in your area will create real change✨ One way we do this is by creating a strong brand identity, this includes your messaging and tone of voice. By presenting a cohesive and professional image, you'll be able to command higher prices and attract more high-quality clients. If you're ready to take your permanent makeup business to the next level and stand out in a crowded market, reply to this email and let's schedule a quick demo call so we can show you how we can help📞 Remember, we guarantee 30 bookings in 90 days while making you stand in a crowded market or we will work for free, so what do you have to lose? 🧐 🎙️ Real Stories Unveiled: Honest Chats with Delighted Clients of a Skillful Permanent Makeup Artist! Best, Nicolas!"
    },
    {
     "k": "wait",
     "t": "3 days"
    },
    {
     "k": "email",
     "s": "The power of a strong online presence 🔓",
     "t": "Hey [her first name] 👋, In today's digital age, having a strong online presence is crucial for any business. But as permanent makeup artists, we may not have the time or know how to create and maintain a social media profile. That's where we come in. We'll help you to set up social media profile on the platforms that make the most sense for your niche. But it's not just about having a social media profile it's also about making sure it's easily found by potential clients. That's why we use marketing techniques to make sure your social media profiles will be found for the right target audience ✅ Having a strong online presence will not only make you look more professional but will also make it easier for potential clients to book with you 📖 Ready to take your online presence to the next level? Reply to this email and let's get started 💻 Remember, we guarantee 30 bookings in less than 90 days or we will work for free 💯 so what do you have to lose? 📣 Revealing Insider Scoop: Genuine Interviews with Ecstatic Clients of a Gifted Permanent Makeup Artist! Best, Nicolas!"
    },
    {
     "k": "wait",
     "t": "3 days"
    },
    {
     "k": "email",
     "s": "How To Get More Bookings Without Overworking On Social Media",
     "t": "Hello [her first name]! As a permanent makeup artist, you're probably always looking for ways to get more bookings 📅 With so many people spending time on social media, it can be tempting to focus all of your efforts there 📱👀 But here's the thing: social media can be a time-suck! ⏰🙅 ♀️ It's easy to get caught up in the endless scroll and before you know it, hours have passed and you haven't made any progress on your to-do list 🤯 That's why we recommend a more balanced approach to social media marketing. Yes, it's important to have a presence on the platforms your clients use, but it's not the only way to get bookings🌟 In our 90-day program, we'll help you create a social media strategy that's focused and effective. We'll help you identify the right platforms for your business and create a content calendar that saves you time and helps you get results 💪 But social media is just one piece of the puzzle... We'll also use other tactics, such as SMS marketing and content marketing, to get you in front of more potential clients and convert them into paying customers💰 If you're ready to get more bookings without overworking on social media, reply to this email and let's get started 📩 Remember, we offer 30 Bookings in 90 days without overworking on social media or we'll work for free, so what do you have to lose? 💁 ♀️ You can book a demo call via the link below and I'll show you things you don't know existed in the PMU world. 📯 Exposing Hidden Gems: Authentic Testimonials from Happy Clients of a Talented Permanent Makeup Artist!"
    },
    {
     "k": "wait",
     "t": "98 hours"
    },
    {
     "k": "email",
     "s": "How to confidently ask for deposits and avoid no-shows? 🧠",
     "t": "[her first name], As a permanent makeup artist, you know that no-shows and last-minute cancellations can be frustrating and costly ❌ It's important to have policies in place to minimize these issues, and one way to do that is by requiring a deposit. But for many artists, asking for a deposit can be intimidating. You may worry about offending potential clients or scaring them away. That's where we come in. We'll provide you with scripts and training on how to confidently and professionally ask for a deposit 📜 We'll also teach you how to handle objections and negotiate payment terms in a very friendly way 🤝 In addition to minimizing no-shows and cancellations, requiring a deposit can also help you attract higher-quality clients who are more likely to follow through with their appointments. If you're ready to take control of your schedule and start confidently asking for deposits, reply to this email and let's get started. Just a reminder, we GUARANTEE 30 bookings in 90 days or we'll work for free until you hit the 30 bookings, so what are you waiting for?\" 🤔💪🏼 💯 Insider Reports Exposed: Genuine Interviews with Elated Clients of an Exceptional Permanent Makeup Artist! Best, Nicolas!!"
    },
    {
     "k": "wait",
     "t": "3 days"
    },
    {
     "k": "email",
     "s": "Get Bookings without discounting services? 💰",
     "t": "Hey [her first name] 👋 As a permanent makeup artist, you've invested a lot of time and money in developing your skills and building your business💰 It's important to charge rates that reflect the value you provide to your clients. But in a competitive market, it can be tempting to lower the prices in order to attract more clients. 📉 The problem is, that discounting the services can devalue your own work, but also lower the motivation to continue being a PMU artist 🤔 So how do you get more bookings without resorting to discounts? It's all about positioning yourself as the go-to expert in your area 🌟 In our 90-day program, we'll help you differentiate your business and showcase your expertise through different marketing tactics. 📈 By demonstrating the value you provide, you'll be able to attract higher-paying clients who are willing to pay for quality. 💸 If you're ready to stop discounting your services and start attracting higher-paying clients, reply to this email and let's get started. We GUARANTEE 30 bookings in less than 90 days or we will work for free. 💯 [her first name], are you still here? 😊 🌟 Unveiling True Experiences: Candid Inteviews with Satisfied Clients of an Impressive Permanent Makeup Artist! Nicolas!"
    },
    {
     "k": "wait",
     "t": "5 days"
    },
    {
     "k": "email",
     "s": "Prevent From Being Controlled ⚠️",
     "t": "Hey [her first name], 📅 As a permanent makeup artist, you're probably always looking for ways to get more bookings. But between seeing clients, managing your business, family and possibly even having a day job, you may feel like you don't have enough time to devote to marketing ⏰ The good news is, you don't have to spend time on marketing to get results and not to do any techy stuff. In our 90-day program, we'll help you create a marketing plan that's focused and effective, so you can focus 100% on doing permanent makeup and what you love without sacrificing all your free time🕰️ We'll help you identify the tactics that will give you the best return on your investment. We'll provide you with the right tools to make the most of your time. Ready to get more bookings without spending all your time on marketing? click the link below and let's get started. You are 100% covered with our 30 bookings in less than 90 days GUARANTEE or we will work for free ✅ 📣 Insider Insights Revealed: Authentic Testimonials from Thrilled Clients of a Skilled Permanent Makeup Artist! Best, Nicolas."
    },
    {
     "k": "wait",
     "t": "1 hour"
    },
    {
     "k": "sms",
     "t": "Hey [her first name]! it's [the sender's first name] with PMU Bookings On Demand. We face a high demand in [her area]. Do you still need help in getting more bookings?"
    },
    {
     "k": "wait",
     "t": "3 days"
    },
    {
     "k": "email",
     "s": "How to get more bookings without feeling overwhelmed?😵‍💫",
     "t": "[her first name], running a business is tough, and as a permanent makeup artist, you can have a lot on your plate😵 💫 Between seeing clients, managing finances, and possibly even try doing your own marketing, family and it's easy to feel overwhelmed. That's where we come in... In our 90-day program, we'll take over your marketing and lead generation, so you can focus on what you do best providing top-quality services to your clients 💖 We'll use proven tactics to get you in front of more potential clients, and we'll provide you with the tools and support you to close the sale and turn those leads into paying customers. By outsourcing your marketing, you'll be able to free up your time and energy to focus on what matters most growing your business and serving your clients. Keep in mind, we can work with 1 artist per spot and we will get a minimum of 30 bookings in less than 90 days without feeling overwhelmed. [her first name] I'm looking forward to meeting you, 🔓 Discover Untold Stories: Genuine Interviews with Delighted Clients of an Incredible Permanent Makeup Artist! Nicolas!"
    },
    {
     "k": "wait",
     "t": "4 days"
    },
    {
     "k": "email",
     "s": "Last chance to get 30 bookings in 90 days (or we'll work for free)",
     "t": "Hey [her first name], 👋 This is it the final stretch of our 90-day program. If you've been following along, you know that we specialize in helping permanent makeup artists to get more bookings and grow their businesses. And we're so confident in our ability to get results for you that we're offering a special guarantee If you don't get 24 bookings in 90 days, we'll work for free. But we don't want it to come to that. We want to help you succeed and reach your goals. That's why we've been working hard to get you in front of more potential clients and providing you with the tools and support you need to close the sale. If you're ready to take your PMU business to the next level and get 24 bookings in 90 days witout make it a time consuming, reply to this email and let's make it happen. Best, Nicolas! ❤️ P.S: 😍 Authentic Testimonials Unleashed: Firsthand Accounts from Happy Clients of a Talented Permanent Makeup Artist!"
    },
    {
     "k": "wait",
     "t": "5 days"
    },
    {
     "k": "email",
     "s": "[her first name], time is running out ⏰",
     "t": "[her first name], time is running out⏰ Our 90-day program and get a minimum of 30 bookings in 90 days (or we will work for free). As a permanent makeup artist, you know the importance of attracting new clients. But let's be real, with so many other things on plate, it can be tough to find the time and energy to make it happen. 😴 We're a team of marketing experts and we specialize in helping ONLY permanent makeup artists. We know the struggles, we have the tools and strategies to overcome them. We're so confident in our ability to get results for you that we're offering that special guarantee. Our 90-day program includes: 1. Generate the opportunities for you (we will do the techy stuff) 📈 2. Warm the potential clients up with our system and make them excited🔥 3. Tools and support to close the sale, by making the process short and simple to turn those leads into paying customers💸 If you're ready to take your permanent makeup business to the next level, reply to this email and let's get started. 💪🏼💄 🎙️Unveiling Genuine Experiences: Candid Chats with Ecstatic Clients of a Remarkable Permanent Makeup Artist! Best, Nicolas!"
    }
   ]
  }
 ],
 "dcfu": [
  {
   "name": "Didn't Close - Follow Up Messages",
   "v": 15,
   "steps": [
    {
     "k": "wait",
     "t": "24.1 hours"
    },
    {
     "k": "email",
     "s": "PMU Bookings On Demand - Client Testimonials",
     "t": "[her first name], I wanted to follow-up with you regarding our conversation yesterday. I'm really excited about working with you in the [her area] Area! Here are a few testimonials from our customers that I thought you might want to review: ----- \"I've been a permanent makeup artist for over 22 years and can honestly say Nicolas and the whole PMU Bookings On Demand crew is the first PMU company that gets it. They get my business, understand my competition and have innovative ideas to help my company grow. I've hired other PMU companies before and always ended up disappointed. With Nicolas and his team, I feel like they work with me; I'm not just another client. They deliver strong results and are never too busy to talk with me. I've seen my business steadily grow every month since hiring PMU Bookings On Demand. I'm not one to write testimonials, but because of a testimonial on their site, I decided to give them a try. It was the best investment I've made in my business to date!\" Tonny Petti Timeless Beauty's “I’ve used other marketing companies in the past, but at the end of the day, we are no longer working with them. We turned to PMU Bookings On Demand to handle our online marketing. Nicolas and his team have done a great job for me, taking my company from where it was to where it is today. I am continually growing, generating new bookings and 5-star reviews daily. It’s great to see the progress I’m making.” Deyonne Hallberg H U E M O N B E A U T Y “I have been working with PMU Bookings On Demand since the beginning of 2022 and have been very pleased with the service. Prior to working with them I had attempted to have Groupon run our internet marketing efforts with very little success. Nicolas and the PMU Bookings On Demand team came in with a proactive internet marketing strategy that included a re-vamped, Maps Optimization and Social Media. Since partnering with them, I have seen a significant increase in generating high-quality inquiries for PMU services, attracting clients who pay a deposit and reliably show up for their appointments. If you are looking to take your PMU business to the next level online then I would highly recommend PMU Bookings On Demand . ” Yeni Zaghen PhiBrows By Yeni Zaghen I feel confident that we can get equal or possibly even better results for your business and look forward to getting a testimonial letter like this from you in a few months. Talk to you soon! [the sender's email signature]"
    },
    {
     "k": "wait",
     "t": "2 minutes"
    },
    {
     "k": "sms",
     "t": "[her first name] it was great connecting with you! I just sent you an email with some client testimonials. Shoot me a quick reply to confirm that you got that email. [the sender's first name]"
    },
    {
     "k": "wait",
     "t": "2 days"
    },
    {
     "k": "email",
     "s": "PMU Bookings On Demand - Live Examples & Case Studies VIDEO",
     "t": "[her first name], I hope this email reaches you well. As part of my effort to provide you with every piece of information, you need to be confident that you are choosing the best online marketing partner to help take your PMU business to the next level, I wanted to send you a video outlining some of our other clients’ successes. The video below demonstrates how consistently our process has proven to help PMU businesses dominate the social media in highly competitive markets. Take a look: >\"> Click Here To Review the Case Study I look forward to implementing these proven strategies for and with you. Talk to you soon. [the sender's email signature]"
    },
    {
     "k": "wait",
     "t": "2 minutes"
    },
    {
     "k": "sms",
     "t": "[her first name], I just sent you an email with another case study for you to review. In case you didn’t receive it, you can access it by clicking here: https://youtu.be/-anXBo2pPpU Let me know a good time for a quick follow-up call to discuss the next steps."
    },
    {
     "k": "wait",
     "t": "3 days"
    },
    {
     "k": "sms",
     "t": "[her first name] I hope the presentation was helpful, and you can see the path to [her goal] with our solution! I'm excited to work with you in the [her area] area! What’s holding you back from getting started right now?"
    },
    {
     "k": "wait",
     "t": "3 days"
    },
    {
     "k": "sms",
     "t": "Hey [her first name], where should we go from here?"
    },
    {
     "k": "wait",
     "t": "5 days"
    },
    {
     "k": "sms",
     "t": "[her first name], it's [the sender's first name] with PMU Bookings On Demand! We still have 1 spot left in [her area], I don't want to miss the opportunity to take care of you. How can I best support you in taking the next step toward your goal?"
    },
    {
     "k": "wait",
     "t": "5 days"
    },
    {
     "k": "sms",
     "t": "Hey [her first name], it’s [the sender's first name], just want to verify that you are receiving my messages. I don't want to waste our time or bother you."
    },
    {
     "k": "wait",
     "t": "5 days"
    },
    {
     "k": "sms",
     "t": "Hi [her first name], this is [the sender's first name]. You reached out to us for help, but then went quiet. Be honest with me — what’s holding you back from taking the next step?"
    },
    {
     "k": "wait",
     "t": "5 days"
    },
    {
     "k": "sms",
     "t": "Hi [her first name], it’s [the sender's first name]. Just wanted to follow up about growing your PMU bookings. If finances are what’s holding you back, we can make a flexible month-to-month option — would that help?"
    },
    {
     "k": "wait",
     "t": "14 days"
    },
    {
     "k": "sms",
     "t": "Hi, [her first name]! I hope you’re doing well. I wanted to check in and see if you’re still interested in getting more PMU bookings?"
    },
    {
     "k": "wait",
     "t": "2 days"
    },
    {
     "k": "move",
     "t": "Then she gets the \"Long term follow-up\" texts and emails (see that box)."
    }
   ]
  },
  {
   "name": "Demo Didn't close stage -> Webhook - Updated",
   "v": 9,
   "steps": [
    {
     "k": "wait",
     "t": "24.1 hours"
    },
    {
     "k": "email",
     "s": "Dominate A New PMU Market📈💥",
     "t": "As a permanent makeup artist, you have a unique skill set and passion for helping people feel their best, but running a successful business is no easy 🤯 You may find yourself struggling with things like finding time to speak with leads 📞, feeling uncomfortable asking for deposits 💰, or competing with other artists and feeling pressure to discount services. That's where we come in. We're a team of marketing experts 🚀 and we specialise in helping permanent makeup artists just like you 💁 ♀️ We know the struggles and we have the tools and strategies to overcome them 🛠️ We're so confident in our ability to get results for you that we're offering 30 bookings in 90 days or we'll work for free 💯... We'll take care of the marketing, lead generation and all the techy parts so you can focus 100% on doing what you love, using proven tactics to get you in front of more potential clients 🎯, nurturing and making them being excited to meet you 🤩 We'll also provide you with the tools and support you need to close the sale and turn those leads into paying customers 💰💵 And the best part? We have an exclusivity policy and can work with only 1 artist per area, why? because we want the success of our artists, this is a PARTNERSHIP 🤝 If you're ready to take your permanent makeup business to the next level 🚀, click the link below to schedule a call and let's get started 🙌 🔒 Insider Secrets Revealed: Candid Interviews with Satisfied Clients of a Talented Permanent Makeup Artist Nicolas ❤️"
    },
    {
     "k": "wait",
     "t": "2 days"
    },
    {
     "k": "email",
     "s": "The #1 reason PMU artists struggle to get bookings (and how to fix it)",
     "t": "Hey [her first name] 👋 As a permanent makeup artist, you know that attracting new clients is key to the success of your business 💰 But for many artists, getting bookings can be a challenge 😔 There's one major reason why this happens: they're not visible to their target audience 👀 Think about it... If potential clients don't know you exist, they can't book with you. It's as simple as that. That's why we use a variety of tactics to get you in front of the right people at the right time 🎯 But we don't just stop there... 🟢 We also help to convert those leads into paying customers 💵 by providing you with the tools and support you need to close the sale 🤝. This includes scripts for handling objections, building a personal connection with the clients and training on how to ask for the deposit with confidence right ON THE SPOT 💪 And a smart AI robot that engages with the leads and makes them excited before they meet you! 🤖💬 If you're ready to finally start getting the bookings you deserve 🚀, reply to this email and let's get started. Remember, we guarantee 30 paid clients that will SHOW UP in 90 days or we will work for free so you have nothing to lose. Feel free to chat with me here or just book a 5-10 minutes quick call in the link below, Nicolas! 😊 📢🔒 Unlock Exclusive Insights: Hear Directly from Thrilled Clients of an Amazing Permanent Makeup Artist!"
    },
    {
     "k": "wait",
     "t": "3.6 hours"
    },
    {
     "k": "email",
     "s": "How to stand out in a crowded market? 🐑",
     "t": "Hey [her first name], As a permanent makeup artist, you know how crowded and competitive the market can be 🐑 It can be tough to stand out from the pack and attract the right clients. Differentiating your business and position yourself as the go-to expert in your area will create real change✨ One way we do this is by creating a strong brand identity, this includes your messaging and tone of voice. By presenting a cohesive and professional image, you'll be able to command higher prices and attract more high-quality clients. If you're ready to take your permanent makeup business to the next level and stand out in a crowded market, reply to this email and let's schedule a quick demo call so we can show you how we can help📞 Remember, we guarantee 30 bookings in 90 days while making you stand in a crowded market or we will work for free, so what do you have to lose? 🧐 🎙️ Real Stories Unveiled: Honest Chats with Delighted Clients of a Skillful Permanent Makeup Artist! Best, Nicolas!"
    },
    {
     "k": "wait",
     "t": "3 days"
    },
    {
     "k": "email",
     "s": "The power of a strong online presence 🔓",
     "t": "Hey [her first name] 👋, In today's digital age, having a strong online presence is crucial for any business. But as permanent makeup artists, we may not have the time or know how to create and maintain a social media profile. That's where we come in. We'll help you to set up social media profile on the platforms that make the most sense for your niche. But it's not just about having a social media profile it's also about making sure it's easily found by potential clients. That's why we use marketing techniques to make sure your social media profiles will be found for the right target audience ✅ Having a strong online presence will not only make you look more professional but will also make it easier for potential clients to book with you 📖 Ready to take your online presence to the next level? Reply to this email and let's get started 💻 Remember, we guarantee 30 bookings in less than 90 days or we will work for free 💯 so what do you have to lose? 📣 Revealing Insider Scoop: Genuine Interviews with Ecstatic Clients of a Gifted Permanent Makeup Artist! Best, Nicolas!"
    },
    {
     "k": "wait",
     "t": "3 days"
    },
    {
     "k": "email",
     "s": "How To Get More Bookings Without Overworking On Social Media",
     "t": "Hello [her first name]! As a permanent makeup artist, you're probably always looking for ways to get more bookings 📅 With so many people spending time on social media, it can be tempting to focus all of your efforts there 📱👀 But here's the thing: social media can be a time-suck! ⏰🙅 ♀️ It's easy to get caught up in the endless scroll and before you know it, hours have passed and you haven't made any progress on your to-do list 🤯 That's why we recommend a more balanced approach to social media marketing. Yes, it's important to have a presence on the platforms your clients use, but it's not the only way to get bookings🌟 In our 90-day program, we'll help you create a social media strategy that's focused and effective. We'll help you identify the right platforms for your business and create a content calendar that saves you time and helps you get results 💪 But social media is just one piece of the puzzle... We'll also use other tactics, such as SMS marketing and content marketing, to get you in front of more potential clients and convert them into paying customers💰 If you're ready to get more bookings without overworking on social media, reply to this email and let's get started 📩 Remember, we offer 30 Bookings in 90 days without overworking on social media or we'll work for free, so what do you have to lose? 💁 ♀️ You can book a demo call via the link below and I'll show you things you don't know existed in the PMU world. 📯 Exposing Hidden Gems: Authentic Testimonials from Happy Clients of a Talented Permanent Makeup Artist!"
    },
    {
     "k": "wait",
     "t": "98 hours"
    },
    {
     "k": "email",
     "s": "How to confidently ask for deposits and avoid no-shows? 🧠",
     "t": "[her first name], As a permanent makeup artist, you know that no-shows and last-minute cancellations can be frustrating and costly ❌ It's important to have policies in place to minimize these issues, and one way to do that is by requiring a deposit. But for many artists, asking for a deposit can be intimidating. You may worry about offending potential clients or scaring them away. That's where we come in. We'll provide you with scripts and training on how to confidently and professionally ask for a deposit 📜 We'll also teach you how to handle objections and negotiate payment terms in a very friendly way 🤝 In addition to minimizing no-shows and cancellations, requiring a deposit can also help you attract higher-quality clients who are more likely to follow through with their appointments. If you're ready to take control of your schedule and start confidently asking for deposits, reply to this email and let's get started. Just a reminder, we GUARANTEE 30 bookings in 90 days or we'll work for free until you hit the 30 bookings, so what are you waiting for?\" 🤔💪🏼 💯 Insider Reports Exposed: Genuine Interviews with Elated Clients of an Exceptional Permanent Makeup Artist! Best, Nicolas!!"
    },
    {
     "k": "wait",
     "t": "3 days"
    },
    {
     "k": "email",
     "s": "Get Bookings without discounting services? 💰",
     "t": "Hey [her first name] 👋 As a permanent makeup artist, you've invested a lot of time and money in developing your skills and building your business💰 It's important to charge rates that reflect the value you provide to your clients. But in a competitive market, it can be tempting to lower the prices in order to attract more clients. 📉 The problem is, that discounting the services can devalue your own work, but also lower the motivation to continue being a PMU artist 🤔 So how do you get more bookings without resorting to discounts? It's all about positioning yourself as the go-to expert in your area 🌟 In our 90-day program, we'll help you differentiate your business and showcase your expertise through different marketing tactics. 📈 By demonstrating the value you provide, you'll be able to attract higher-paying clients who are willing to pay for quality. 💸 If you're ready to stop discounting your services and start attracting higher-paying clients, reply to this email and let's get started. We GUARANTEE 30 bookings in less than 90 days or we will work for free. 💯 [her first name], are you still here? 😊 🌟 Unveiling True Experiences: Candid Inteviews with Satisfied Clients of an Impressive Permanent Makeup Artist! Nicolas!"
    },
    {
     "k": "wait",
     "t": "5 days"
    },
    {
     "k": "email",
     "s": "Prevent From Being Controlled ⚠️",
     "t": "Hey [her first name], 📅 As a permanent makeup artist, you're probably always looking for ways to get more bookings. But between seeing clients, managing your business, family and possibly even having a day job, you may feel like you don't have enough time to devote to marketing ⏰ The good news is, you don't have to spend time on marketing to get results and not to do any techy stuff. In our 90-day program, we'll help you create a marketing plan that's focused and effective, so you can focus 100% on doing permanent makeup and what you love without sacrificing all your free time🕰️ We'll help you identify the tactics that will give you the best return on your investment. We'll provide you with the right tools to make the most of your time. Ready to get more bookings without spending all your time on marketing? click the link below and let's get started. You are 100% covered with our 30 bookings in less than 90 days GUARANTEE or we will work for free ✅ 📣 Insider Insights Revealed: Authentic Testimonials from Thrilled Clients of a Skilled Permanent Makeup Artist! Best, Nicolas."
    },
    {
     "k": "wait",
     "t": "1 hour"
    },
    {
     "k": "sms",
     "t": "Hey [her first name]! it's [the sender's first name] with PMU Bookings On Demand. We face a high demand in [her area]. Do you still need help in getting more bookings?"
    },
    {
     "k": "wait",
     "t": "3 days"
    },
    {
     "k": "email",
     "s": "How to get more bookings without feeling overwhelmed?😵‍💫",
     "t": "[her first name], running a business is tough, and as a permanent makeup artist, you can have a lot on your plate😵 💫 Between seeing clients, managing finances, and possibly even try doing your own marketing, family and it's easy to feel overwhelmed. That's where we come in... In our 90-day program, we'll take over your marketing and lead generation, so you can focus on what you do best providing top-quality services to your clients 💖 We'll use proven tactics to get you in front of more potential clients, and we'll provide you with the tools and support you to close the sale and turn those leads into paying customers. By outsourcing your marketing, you'll be able to free up your time and energy to focus on what matters most growing your business and serving your clients. Keep in mind, we can work with 1 artist per spot and we will get a minimum of 30 bookings in less than 90 days without feeling overwhelmed. [her first name] I'm looking forward to meeting you, 🔓 Discover Untold Stories: Genuine Interviews with Delighted Clients of an Incredible Permanent Makeup Artist! Nicolas!"
    },
    {
     "k": "wait",
     "t": "4 days"
    },
    {
     "k": "email",
     "s": "Last chance to get 30 bookings in 90 days (or we'll work for free)",
     "t": "Hey [her first name], 👋 This is it the final stretch of our 90-day program. If you've been following along, you know that we specialize in helping permanent makeup artists to get more bookings and grow their businesses. And we're so confident in our ability to get results for you that we're offering a special guarantee If you don't get 24 bookings in 90 days, we'll work for free. But we don't want it to come to that. We want to help you succeed and reach your goals. That's why we've been working hard to get you in front of more potential clients and providing you with the tools and support you need to close the sale. If you're ready to take your PMU business to the next level and get 24 bookings in 90 days witout make it a time consuming, reply to this email and let's make it happen. Best, Nicolas! ❤️ P.S: 😍 Authentic Testimonials Unleashed: Firsthand Accounts from Happy Clients of a Talented Permanent Makeup Artist!"
    },
    {
     "k": "wait",
     "t": "5 days"
    },
    {
     "k": "email",
     "s": "[her first name], time is running out ⏰",
     "t": "[her first name], time is running out⏰ Our 90-day program and get a minimum of 30 bookings in 90 days (or we will work for free). As a permanent makeup artist, you know the importance of attracting new clients. But let's be real, with so many other things on plate, it can be tough to find the time and energy to make it happen. 😴 We're a team of marketing experts and we specialize in helping ONLY permanent makeup artists. We know the struggles, we have the tools and strategies to overcome them. We're so confident in our ability to get results for you that we're offering that special guarantee. Our 90-day program includes: 1. Generate the opportunities for you (we will do the techy stuff) 📈 2. Warm the potential clients up with our system and make them excited🔥 3. Tools and support to close the sale, by making the process short and simple to turn those leads into paying customers💸 If you're ready to take your permanent makeup business to the next level, reply to this email and let's get started. 💪🏼💄 🎙️Unveiling Genuine Experiences: Candid Chats with Ecstatic Clients of a Remarkable Permanent Makeup Artist! Best, Nicolas!"
    }
   ],
   "note": "This one also starts when she enters this stage."
  }
 ],
 "money": [
  {
   "name": "Demo didn't Close (Had no money) stage -> Webhook + LTN",
   "v": 7,
   "steps": [
    {
     "k": "wait",
     "t": "5 minutes"
    },
    {
     "k": "move",
     "t": "Then she gets the \"Long term follow-up\" texts and emails (see that box)."
    }
   ]
  }
 ],
 "strat": [
  {
   "name": "🎯 Strategy Call + Reminders (Sales)",
   "v": 61,
   "steps": [
    {
     "br": "Social Proof",
     "k": "move",
     "t": "Also starts \"Strategy Call + Reminders (Sales) - Hot Lead Testimonials\" (not shown here)."
    },
    {
     "br": "NO Social Proof",
     "k": "email",
     "s": "Confirming our follow up call",
     "t": "[her first name], your follow up call with [the sender's first name] is scheduled for [call time, written by an AI step]. Here’s the meeting link: [Zoom link]"
    },
    {
     "br": "NO Social Proof",
     "k": "wait",
     "t": "2 minutes"
    },
    {
     "br": "NO Social Proof",
     "k": "sms",
     "t": "[her first name] we're all set for our follow up call on [call time, written by an AI step], just sent the details to your inbox."
    },
    {
     "br": "NO Social Proof",
     "k": "wait",
     "t": "5 minutes"
    },
    {
     "br": "NO Social Proof",
     "k": "wait",
     "t": "until 1 day before the call"
    },
    {
     "br": "NO Social Proof",
     "k": "sms",
     "t": "See you [call time, written by an AI step] [her first name], look forward to reconnecting - [the sender's first name]"
    },
    {
     "br": "NO Social Proof",
     "k": "email",
     "s": "Reminder of our call tomorrow",
     "t": "[her first name], a friendly reminder that your follow up call with [the sender's first name] is scheduled for tomorrow at [call date and time]. Look forward to reconnecting - [the sender's first name]"
    },
    {
     "br": "NO Social Proof",
     "k": "wait",
     "t": "until 1 hour before the call"
    },
    {
     "br": "NO Social Proof",
     "k": "sms",
     "t": "Getting prepped now, see you in an hour [her first name] Here's the zoom link: [Zoom link]"
    },
    {
     "br": "NO Social Proof",
     "k": "email",
     "s": "See you on zoom in an hour",
     "t": "Hey [her first name], Quick reminder: our call is in one hour. I've reviewed my notes from our last conversation and as mentioned had some ideas on how we can grow your clientele, I'll show you soon now. Meeting Link: [Zoom link] Talk soon, [the sender's first name]"
    },
    {
     "br": "NO Social Proof",
     "k": "wait",
     "t": "54 minutes"
    },
    {
     "br": "NO Social Proof",
     "k": "sms",
     "t": "Hopping on the zoom now, check your email for the link"
    },
    {
     "br": "NO Social Proof",
     "k": "move",
     "t": "Then she gets the \"Long term follow-up\" texts and emails (see that box)."
    }
   ],
   "note": "Starts when the call is booked (not by the stage)."
  }
 ],
 "qs": [
  {
   "name": "Quick Start Call booked -> Client Journey: Quick Start Call",
   "v": 7,
   "steps": [
    {
     "br": "Call moved",
     "k": "sms",
     "t": "Hi [her first name]! Your call with [the coach's first name] is now moved to [call date] at [call time]. See you then! 😊 The new Zoom link is in your email."
    },
    {
     "br": "Call moved",
     "k": "email",
     "s": "Your PMU bookings setup call was moved 📅",
     "t": "Hi [her first name], Your call with [the coach's first name] is now moved to [call date] at [call time] . Please join from a laptop or iPad (not your phone). Join Zoom See you then! PMU Bookings On Demand"
    },
    {
     "br": "Call moved",
     "k": "wait",
     "t": "until 1 day before the call"
    },
    {
     "br": "Call moved",
     "k": "sms",
     "t": "Hi [her first name], tomorrow at [call time] is your call with [the coach's first name] to get your PMU bookings started! Join from a laptop or iPad with your Facebook login ready. Your Zoom link is in your email 📧"
    },
    {
     "br": "Call moved",
     "k": "email",
     "s": "Tomorrow: your PMU bookings setup call",
     "t": "Hi [her first name], Tomorrow at [call time] is your call with [the coach's first name] to get your PMU bookings started! ✔ Join from a laptop or iPad (not your phone) ✔ Have your Facebook login ready Join Zoom See you tomorrow! PMU Bookings On Demand"
    },
    {
     "br": "Call moved",
     "k": "wait",
     "t": "until 1 hour before the call"
    },
    {
     "br": "Call moved",
     "k": "sms",
     "t": "[her first name], your PMU bookings setup call starts in 1 hour! 💻 Open your email on your laptop or iPad and click the Zoom link. Have your Facebook login ready!"
    },
    {
     "br": "Call moved",
     "k": "email",
     "s": "We start in 1 hour 💻",
     "t": "Hi [her first name], Your PMU bookings setup call with [the coach's first name] starts in 1 hour! Click below from your laptop or iPad , and have your Facebook login ready. Join Zoom See you soon! PMU Bookings On Demand"
    },
    {
     "br": "New booking",
     "k": "sms",
     "t": "Hi [her first name]! 🎉 Your call with [the coach's first name] to start getting you more permanent makeup bookings is set for [call date] at [call time]. We'll set up your ads together, so please join from a laptop or iPad (not your phone) and have your Facebook login ready. The Zoom link is in your email 📧 Before the call, see how other PMU artists filled their calendars: 👉 https://www.pmu-bookings.com/success_interviews-3404"
    },
    {
     "br": "New booking",
     "k": "email",
     "s": "Your PMU bookings setup call is booked 🎉",
     "t": "Hi [her first name], Your call with [the coach's first name] to start getting you more permanent makeup bookings is set for [call date] at [call time] . We'll set up your ads together on the call, so please: ✔ Join from a laptop or iPad (not your phone) ✔ Have your Facebook login ready Join Zoom Before the call, see how other PMU artists filled their calendars: 👉 Watch their stories See you soon! PMU Bookings On Demand"
    },
    {
     "br": "New booking",
     "k": "wait",
     "t": "until 1 day before the call"
    },
    {
     "br": "New booking",
     "k": "sms",
     "t": "Hi [her first name], tomorrow at [call time] is your call with [the coach's first name] to get your PMU bookings started! Join from a laptop or iPad with your Facebook login ready. Your Zoom link is in your email 📧"
    },
    {
     "br": "New booking",
     "k": "email",
     "s": "Tomorrow: your PMU bookings setup call",
     "t": "Hi [her first name], Tomorrow at [call time] is your call with [the coach's first name] to get your PMU bookings started! ✔ Join from a laptop or iPad (not your phone) ✔ Have your Facebook login ready Join Zoom See you tomorrow! PMU Bookings On Demand"
    },
    {
     "br": "New booking",
     "k": "wait",
     "t": "until 1 hour before the call"
    },
    {
     "br": "New booking",
     "k": "sms",
     "t": "[her first name], your PMU bookings setup call starts in 1 hour! 💻 Open your email on your laptop or iPad and click the Zoom link. Have your Facebook login ready!"
    },
    {
     "br": "New booking",
     "k": "email",
     "s": "We start in 1 hour 💻",
     "t": "Hi [her first name], Your PMU bookings setup call with [the coach's first name] starts in 1 hour! Click below from your laptop or iPad , and have your Facebook login ready. Join Zoom See you soon! PMU Bookings On Demand"
    }
   ],
   "note": "Starts when the call is booked (not by the stage)."
  },
  {
   "name": "PPA terms text after Quick Start booking (Chloe 12/16)",
   "v": 8,
   "steps": [
    {
     "br": "Fee on file",
     "k": "wait",
     "t": "1 minute"
    },
    {
     "br": "Fee on file",
     "k": "sms",
     "t": "Here's how it works [her first name]👇 ✅ $0 upfront and no monthly fee ✅ We run your ads, follow up with every lead, and book them on your calendar ✅ The new client pays a $50 deposit when she books. That goes to us ✅ You pay $[her fee] only after she shows up for her first treatment. No show = you pay nothing ✅ Her second treatment and all upsells are 100% yours For the ads, we recommend about $20 a day. So there is no risk for you: you only pay after you get paid 🙌 We'll go over everything together on your Quick Start Call."
    },
    {
     "br": "PPA label, no fee",
     "k": "wait",
     "t": "1 minute"
    },
    {
     "br": "PPA label, no fee",
     "k": "sms",
     "t": "Here's how it works [her first name]👇 ✅ $0 upfront and no monthly fee ✅ We run your ads, follow up with every lead, and book them on your calendar ✅ The new client pays a $50 deposit when she books. That goes to us ✅ You pay $75 only after she shows up for her first treatment. No show = you pay nothing ✅ Her second treatment and all upsells are 100% yours For the ads, we recommend about $20 a day. So there is no risk for you: you only pay after you get paid 🙌 We'll go over everything together on your Quick Start Call."
    }
   ],
   "note": "Starts when the call is booked (not by the stage)."
  }
 ],
 "paid": [],
 "dq": [],
 "closed": [
  {
   "name": "Closed Paying Client - Welcome to the program! · paying client",
   "v": 62,
   "steps": [
    {
     "br": "Appointment",
     "k": "sms",
     "t": "[her first name], welcome to the program! 🎊 It's time to begin your onboarding so we can set up your account and launch as soon as possible. Our onboarding process is straightforward and takes just 60-90 minutes to complete. Once you're finished, you'll be able to schedule your launch call! 🚀 Simply click here to start the onboarding: https://www.pmu-bookings.com/onboarding-success-pmu-bookings If you have ANY questions or need assistance with ANYTHING, please don't hesitate to reach out. We're ALWAYS here to help! 🙌 Good luck with the onboarding— don’t share this link with anyone. 🙏"
    },
    {
     "br": "Appointment",
     "k": "email",
     "s": "Congatulations, Welcome to PMU Bookings On Demand!🎊🍾",
     "t": "[her first name], welcome to the program! 🎊 It's time to begin your onboarding so we can set up your account and launch as soon as possible. Our onboarding process is straightforward and takes just 60-90 minutes to complete. Once you're finished, you'll be able to schedule your launch call! 🚀 Simply click here to start the onboarding 👉 Click Here 👈 If you have ANY questions or need assistance with ANYTHING, please don't hesitate to reach out. We're ALWAYS here to help! 🙌 Good luck with the onboarding— don’t share this link with anyone. 🙏"
    },
    {
     "br": "Appointment",
     "k": "wait",
     "t": "5 minutes"
    }
   ],
   "alt": true
  },
  {
   "name": "Closed Paying Client - Welcome to the program! · custom price",
   "v": 62,
   "steps": [
    {
     "br": "Price",
     "k": "sms",
     "t": "[her first name], welcome to the program! 🎊 It's time to begin your onboarding so we can set up your account and launch as soon as possible. Our onboarding process is straightforward and takes just 60-90 minutes to complete. Once you're finished, you'll be able to schedule your launch call! 🚀 Simply click here to start the onboarding: https://www.pmu-bookings.com/onboarding-cp-1 If you have ANY questions or need assistance with ANYTHING, please don't hesitate to reach out. We're ALWAYS here to help! 🙌 Good luck with the onboarding— don’t share this link with anyone. 🙏"
    },
    {
     "br": "Price",
     "k": "email",
     "s": "Congatulations, Welcome to PMU Bookings On Demand!🎊🍾",
     "t": "[her first name], welcome to the program! 🎊 It's time to begin your onboarding so we can set up your account and launch as soon as possible. Our onboarding process is straightforward and takes just 60-90 minutes to complete. Once you're finished, you'll be able to schedule your launch call! 🚀 Simply click here to start the onboarding 👉 Click Here 👈 If you have ANY questions or need assistance with ANYTHING, please don't hesitate to reach out. We're ALWAYS here to help! 🙌 Good luck with the onboarding— don’t share this link with anyone. 🙏"
    },
    {
     "br": "Price",
     "k": "wait",
     "t": "5 minutes"
    }
   ],
   "alt": true
  },
  {
   "name": "Closed Paying Client - Welcome to the program! · pay per appointment",
   "v": 62,
   "steps": [
    {
     "br": "Appointment",
     "k": "wait",
     "t": "5 minutes"
    }
   ],
   "alt": true
  }
 ],
 "ltn": [
  {
   "name": "1.3 Long Term Nurture",
   "v": 16,
   "steps": [
    {
     "k": "move",
     "t": "First stops all her other follow-ups."
    },
    {
     "k": "wait",
     "t": "4 days"
    },
    {
     "k": "email",
     "s": "You built the stage. Now let’s sell out the seats.",
     "t": "Hey [her first name], You’ve spent thousands — maybe tens of thousands — building your business. The beautiful studio. The best pigments and machines. The training, the certifications. It’s like you’ve built a Broadway stage. The problem? The calendar is empty. ❌ Lost revenue. ❌ More stress. ❌ Another month of “hoping” referrals pick up. Word-of-mouth is nice. But it’s not a machine. Our solution? It’s the ticket-selling machine that fills the seats, every single week, with paying clients. We’ve tested it with 200+ PMU artists. It works — whether you’re brand new, plateaued, or running multiple studios. Just ask Deyonne. After starting with us, her bookings skyrocketed — so much that she actually had to hire two new PMU artists to help handle all the clients coming in. Now her calendar stays packed week after week, and her team keeps growing. 👉 Click here to watch Deyonne's story and see how the system works Talk soon, Nicolas"
    },
    {
     "k": "wait",
     "t": "4 days"
    },
    {
     "k": "email",
     "s": "From 2 clients/month → fully booked in 60 days",
     "t": "When Jenna first reached out to us, she was ready to quit PMU. She had just finished her certification, was posting every day on Instagram, and still had only a couple of paying clients a month (mostly friends and family). She told me: 👉 “I don’t know if this will ever work. Maybe I’m not cut out for this.” Fast forward 60 days with our solution? ✅ 27 bookings confirmed. ✅ $14,150 collected. ✅ A steady flow of new clients walking through her door. Jenna didn’t magically “get better” overnight. What changed was the system: Funnels that filtered out the window-shoppers. Ads that positioned her as an expert in her city. AI robot that handled leads even when she was sleeping. The crazy part? Jenna told me she almost didn’t join because she thought: “I just started — maybe it’s too early.” Now she laughs about that. If she can go from almost quitting to being fully booked in 60 days… Why not you? Click here to watch how Jenna did it Talk soon, Nicolas"
    },
    {
     "k": "wait",
     "t": "4 days"
    },
    {
     "k": "email",
     "s": "Why your PMU biz isn’t growing (and how to fix it)",
     "t": "[her first name], let’s be honest. You’re probably a great artist. Your clients love your work. But if your calendar isn’t full… it’s not your art that’s the problem. It’s the bottleneck. Here are the 4 biggest ones I see in PMU businesses every single week: Low Show Rate – You get leads, but too many no-shows. Low Close Rate – People come in for consults, but don’t book. Inconsistent Volume – Some weeks busy, some weeks dead. Pricing Gap – Charging too little to ever really scale. Most artists think they have a “lead problem.” So they try more ads, more posting, more Instagram Reels. But 90% of the time, it’s not a lead problem — it’s a conversion problem. That’s why our solution doesn’t just get you leads. It makes sure those leads: ✅ Are local. ✅ Are qualified. ✅ Actually show up and book. I just dropped a new video breaking down this diagnostic system — so you can figure out your #1 bottleneck today. 👉 Watch the 4 hidden bottlenecks killing most PMU businesses — and how to fix yours instantly Talk soon, Nicolas"
    },
    {
     "k": "wait",
     "t": "4 days"
    },
    {
     "k": "email",
     "s": "Mistakes that nearly killed my first PMU campaigns",
     "t": "Wanna know something funny, [her first name]? The first time I ran ads for a PMU artist, I did what “every other agency” was doing. Low quality leads flooded in. The artist was excited. But here’s what happened: ❌ 80% of leads weren’t qualified. ❌ Most had zero intent. ❌ My client wasted hours chasing people who never booked. She was ready to fire me. And honestly? She should have. That’s when we realized: leads alone don’t matter. Qualified bookings do. That’s why we rebuilt the solution from the ground up: Funnels that ask questions and filter out bad leads. CRM to track and manage every conversation. AI bot that warms leads instantly, so they don’t “shop around.” Now, when artists work with us, they don’t just get random names in a spreadsheet. They get qualified, serious, local clients who are ready to book. It’s the exact reason over 200+ PMU artists stay with us long-term while other agencies churn clients. 👉 Click here to book a call To your success, Nicolas"
    },
    {
     "k": "wait",
     "t": "4 days"
    },
    {
     "k": "email",
     "s": "How Elena built her PMU biz while raising 3 kids",
     "t": "Elena is a mom of three. She loved PMU but was drowning. Her days looked like this: ☑️ Get kids ready for school. ☑️ Post on Instagram. ☑️ Chase leads who never answered. ☑️ Clients (if she was lucky). ☑️ Dinner, bedtime, collapse. She told me: “I was about to quit. I couldn’t keep up with the stress.” That’s when she joined our program. Within 6 weeks: ✅ 22 qualified bookings. ✅ Consistent clients without posting daily. ✅ Time to actually enjoy her family again. She messaged me saying: “This gave me my life back.” If Elena, with three kids and zero tech skills, can build a thriving PMU business… You can too. 👉 Click here to watch how you can do the same Best, Nicolas"
    },
    {
     "k": "wait",
     "t": "4 days"
    },
    {
     "k": "email",
     "s": "Why “more leads” isn’t the answer",
     "t": "[her first name], quick truth bomb: More leads won’t fix your business. Here’s why… ❌ If leads don’t show up → wasted time. ❌ If they aren’t local → wasted effort. ❌ If they can’t afford your services → wasted money. That’s why we don’t focus on “more leads.” We focus on QUALIFIED bookings. Our funnels ask the right questions to qualify them in advance. By the time they reach you, they’re ready to book. 👉 Want leads who actually show up? Click here See you on the inside, Nicolas."
    },
    {
     "k": "wait",
     "t": "7 days"
    },
    {
     "k": "email",
     "s": "30 bookings in 90 days — GUARANTEED.",
     "t": "[her first name] I know it might cross your mind: \"I’m scared to invest in marketing again. I’ve been burned before.” I get it. That’s why we built the boldest guarantee in the industry: 30 Bookings (paying clients) in 90 Days. If you don’t hit it? ✅ We keep working for free until you do. The only catch: you follow the system. (Call leads within 24 hours, follow the script, do the basics.) We share the responsibility. We share the risk. And we share the win when you succeed. Talk soon! Nicolas."
    },
    {
     "k": "wait",
     "t": "7 days"
    },
    {
     "k": "email",
     "s": "Amanda was stuck at $5k/mo… here’s how she broke through",
     "t": "Amanda had been in PMU for 6 years. She was good. Great, even. Her clients loved her. Her reviews were glowing. But she was stuck. $5k–$6k/month, every month. She wanted to hit $15k–$20k consistently, but referrals and Groupon weren’t cutting it. She told me: “I feel like I’ve plateaued. Maybe this is as far as I can go.” After joining our program, here’s what happened: ✅ She started getting 10–15 new clients a week. ✅ She finally raised her prices without fear. ✅ Within 90 days, she had her first $18k month. Her words: “I didn’t realize it could be this easy once the right system was in place.” 👉 If you’re plateaued, let’s break through together. Book your call. Best, Nicolas."
    },
    {
     "k": "wait",
     "t": "7 days"
    },
    {
     "k": "email",
     "s": "[her first name] do you really need to post every day? (Nope.)",
     "t": "There’s a HUGE myth in our industry: “You need to post every day to get clients.” Wrong. Posting daily burns you out. And even if you did, Instagram isn’t a booking system. Here’s the truth: ✅ 10–12 professional posts (your work, your story, your value) is enough. ✅ Our ads, funnels, and AI bot do the heavy lifting. ✅ Bookings come in automatically — without you dancing on TikTok every day. So stop stressing over the algorithm. Focus on your art. We’ll bring the clients, warm them up and make them exciting about your services. You just show up and do your magic. Talk soon, Nicolas"
    },
    {
     "k": "wait",
     "t": "7 days"
    },
    {
     "k": "email",
     "s": "The [her area] area might already be taken…",
     "t": "[her first name], one thing you should know: We only work with one PMU artist per city. Why? Because we don’t want our clients competing against each other. That means once your area is taken, it’s gone. And I can tell you — spots are filling up faster than ever. If growing your PMU business is a priority, don’t wait until someone else in your city takes the spot. 👉 Lock in the [her area] area today — book your free strategy call. To your success, Nicolas"
    },
    {
     "k": "wait",
     "t": "7 days"
    },
    {
     "k": "email",
     "s": "What happens when your area is taken…",
     "t": "Hey [her first name], One thing you might not realize… we only work with ONE PMU artist per city. Why? Because we don’t want our clients competing against each other. Here’s what that means for you: 👉 If someone else in your area signs up first, we can’t work with you. So imagine this… Your competitor down the street becomes the ONLY artist in your city showing up with professional ads, a booking funnel, and an AI that takes care of clients instantly. Every qualified lead in your area? They’re going straight to her. Where does that leave you? Posting on Instagram and hoping referrals save the month. Don’t let that happen. Lock in your city before it’s too late. 📅 Click here to claim your spot now Talk soon, Nicolas."
    },
    {
     "k": "wait",
     "t": "7 days"
    },
    {
     "k": "email",
     "s": "How Livia dominated her small town in 6 weeks",
     "t": "Livia lives in a town most people would call “too small for marketing.” Population: under 25,000. She said to me: 👉 “Everyone already knows everyone. This won’t work here.” But here’s the thing… Most people in her town didn’t even know PMU was an option. After we launched her campaigns, suddenly she was everywhere. ✅ Educating people about brows. ✅ Showing up as the only local authority. ✅ Filling her calendar without Groupon or discounts. In 6 weeks, she had more bookings than she’d gotten in the previous 6 months combined. Now? Clients drive 45 minutes just to see her. Big city or small town — the system works. 👉 See how it would work in your area here Best, Nicolas"
    },
    {
     "k": "wait",
     "t": "7 days"
    },
    {
     "k": "email",
     "s": "Burned by agencies before? You’re not alone.",
     "t": "[her first name], If you’ve ever worked with a marketing agency before and felt completely let down… you’re not alone. Almost every PMU artist I talk to has the same story: ❌ Messenger-only leads that never booked. ❌ “Coaches” who just dumped you with names in a spreadsheet. ❌ No accountability, no results. It’s why so many artists are skeptical. But here’s the difference: ✅ Our funnels qualify people upfront (so you’re not chasing tire-kickers). ✅ Our AI bot engages instantly, even on nights and weekends. ✅ We back it all with our 30 bookings in 90 days GUARANEED. We built this system because we were sick of hearing horror stories about bad agencies. 👉 See how this is different — book a free strategy call Talk soon, Nicolas"
    },
    {
     "k": "wait",
     "t": "7 days"
    },
    {
     "k": "email",
     "s": "The 3 numbers that tell me if your PMU biz will succeed",
     "t": "When I talk to PMU artists, most don’t actually know their numbers. They say “I need more clients” — but they can’t tell me: 1️⃣ How many leads they got last week. 2️⃣ How many showed up. 3️⃣ How many actually booked. And without those numbers? You’re just guessing. That’s why most artists feel stuck. Our system tracks everything for you, down to the exact percentage: ✅ Leads generated. ✅ Show rate. ✅ Close rate. It’s like turning on the headlights when you’ve been driving blind in the dark. 👉 Want me to help you figure out your numbers? Book your free call here Talk soon, Nicolas"
    },
    {
     "k": "wait",
     "t": "7 days"
    },
    {
     "k": "email",
     "s": "The Groupon trap that keeps PMU artists broke",
     "t": "[her first name], let’s talk about Groupon. It sounds like a great idea, right? “Instant clients!” But here’s the dark side nobody tells you: ❌ Those clients are only looking for the cheapest deal. ❌ They almost never come back. ❌ They don’t respect your time or your craft. I can’t tell you how many artists I’ve spoken to who burned themselves out doing $99 brows for Groupon clients that ghosted on their second appointment. That’s not building a business. That’s digging a hole. Our clients don’t need Groupon. They attract women who pay full price, value your artistry, and keep coming back. 👉 Stop the Groupon grind. Click here and let’s build you something real. Talk soon, Nicolas"
    },
    {
     "k": "wait",
     "t": "7 days"
    },
    {
     "k": "email",
     "s": "“I thought I was too new for this”",
     "t": "Jasmine had just gotten certified when she booked a call with me. She said: 👉 “I’m too new. I don’t even have 10 paying clients yet. Maybe I should wait.” But here’s the truth: waiting would have only cost her more time, money, and confidence. She took the leap. 8 weeks later: ✅ 19 new bookings. ✅ Her first $5k month. ✅ The confidence to finally charge full price. She told me: “This made me realize I really can do this.” If you’re brand new, the system works even faster — because you’re starting with a clean slate. 👉 Don’t wait until you “feel ready.” Let’s talk now. Best, Nicolas"
    },
    {
     "k": "wait",
     "t": "7 days"
    },
    {
     "k": "email",
     "s": "Why some artists charge $800 while others struggle to get $200?",
     "t": "[her first name], have you ever wondered why some PMU artists can charge $800 for brows… while others struggle to book clients even at $200? It’s not always a skill. It’s positioning. When you’re seen as the authority, price becomes irrelevant. That’s why we help our clients create professional videos where they: ✅ Educate their audience. ✅ Share their story. ✅ Show their expertise. The result? They become the go-to PMU artist in their city. And suddenly, charging premium prices feels natural. Want to become the go-to artist in your area? Click here to book a call Talk soon, Nicolas."
    },
    {
     "k": "wait",
     "t": "250 days"
    }
   ]
  }
 ]
};
export const STAGE_AI: Record<StageKey, StageAi> = {
 "new": {
  "ai": "Survey Discovery AI",
  "what": "books a discovery call"
 },
 "hot": {
  "ai": "Survey Discovery AI",
  "what": "books a discovery call"
 },
 "short": {
  "ai": "Survey Discovery AI",
  "what": "books a discovery call"
 },
 "req": {
  "ai": null
 },
 "conf": {
  "ai": null,
  "note": "Booking a discovery call turns the AI off."
 },
 "dconv": {
  "ai": "Survey Discovery AI",
  "what": "books a discovery call"
 },
 "dns": {
  "ai": "No-show Discovery AI",
  "what": "re-books the discovery call"
 },
 "mns": {
  "ai": "No-show Demo AI",
  "what": "re-books the demo with Diego"
 },
 "dcan": {
  "ai": "Survey Discovery AI",
  "what": "books a discovery call"
 },
 "mcan": {
  "ai": "Demo Reschedule AI",
  "what": "re-books the demo with Diego",
  "note": "Since 12/23: only people who enter this stage from now on."
 },
 "demo": {
  "ai": null
 },
 "sdc": {
  "ai": null,
  "note": "No AI for this stage. PPA Closer AI (books a Quick Start Call) answers only people we put in a pay-per-appointment offer by hand."
 },
 "dcfu": {
  "ai": null,
  "note": "No AI for this stage. PPA Closer AI (books a Quick Start Call) answers only people we put in a pay-per-appointment offer by hand."
 },
 "money": {
  "ai": null,
  "note": "No AI for this stage. PPA Closer AI (books a Quick Start Call) answers only people we put in a pay-per-appointment offer by hand."
 },
 "strat": {
  "ai": null
 },
 "qs": {
  "ai": null,
  "note": "Only if she misses the Quick Start Call, Quick Start No-show AI re-books it (on the client board)."
 },
 "paid": {
  "ai": null
 },
 "dq": {
  "ai": null
 },
 "closed": {
  "ai": null
 },
 "ltn": {
  "ai": null
 }
};
export const STAGE_SUM: Record<StageKey, StageSum | null> = {
 "new": {
  "sms": 4,
  "email": 2,
  "voicemail": 0,
  "call": 0,
  "days": 0,
  "paths": true
 },
 "hot": {
  "sms": 0,
  "email": 0,
  "voicemail": 0,
  "call": 0,
  "days": 0,
  "paths": false
 },
 "short": {
  "sms": 9,
  "email": 5,
  "voicemail": 0,
  "call": 0,
  "days": 4,
  "paths": false
 },
 "req": {
  "sms": 5,
  "email": 3,
  "voicemail": 0,
  "call": 1,
  "days": 0,
  "paths": true
 },
 "conf": {
  "sms": 5,
  "email": 3,
  "voicemail": 0,
  "call": 1,
  "days": 0,
  "paths": true
 },
 "dconv": {
  "sms": 0,
  "email": 0,
  "voicemail": 0,
  "call": 0,
  "days": 0,
  "paths": false
 },
 "dns": {
  "sms": 4,
  "email": 4,
  "voicemail": 1,
  "call": 0,
  "days": 5,
  "paths": false
 },
 "mns": {
  "sms": 4,
  "email": 4,
  "voicemail": 1,
  "call": 0,
  "days": 5,
  "paths": false
 },
 "dcan": {
  "sms": 4,
  "email": 4,
  "voicemail": 0,
  "call": 0,
  "days": 5,
  "paths": false
 },
 "mcan": {
  "sms": 4,
  "email": 4,
  "voicemail": 0,
  "call": 0,
  "days": 5,
  "paths": false
 },
 "demo": {
  "sms": 4,
  "email": 3,
  "voicemail": 0,
  "call": 0,
  "days": 0,
  "paths": true
 },
 "sdc": {
  "sms": 1,
  "email": 11,
  "voicemail": 0,
  "call": 0,
  "days": 33,
  "paths": false
 },
 "dcfu": {
  "sms": 10,
  "email": 13,
  "voicemail": 0,
  "call": 0,
  "days": 43,
  "paths": false
 },
 "money": {
  "sms": 0,
  "email": 0,
  "voicemail": 0,
  "call": 0,
  "days": 0,
  "paths": false
 },
 "strat": {
  "sms": 4,
  "email": 3,
  "voicemail": 0,
  "call": 0,
  "days": 0,
  "paths": true
 },
 "qs": {
  "sms": 4,
  "email": 3,
  "voicemail": 0,
  "call": 0,
  "days": 0,
  "paths": true
 },
 "paid": null,
 "dq": null,
 "closed": {
  "sms": 1,
  "email": 1,
  "voicemail": 0,
  "call": 0,
  "days": 0,
  "paths": true
 },
 "ltn": {
  "sms": 0,
  "email": 17,
  "voicemail": 0,
  "call": 0,
  "days": 101,
  "paths": false
 }
};
