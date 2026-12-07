// Emailing a guest their keepsake card.
//
// The address is passed straight to the email service for one message and is
// never written to the database or the logs. Nothing here is used unless both
// secrets are set on the function:
//   RESEND_API_KEY    an API key from resend.com that can send email
//   CARD_EMAIL_FROM   the sender, such as "Claude Community Cape Town <cards@claudecapetown.com>",
//                     on a domain that has been verified with Resend

export type CardMail = {
  to: string;
  /** The guest's first name, as they signed in. */
  name: string;
  eventName: string;
  /** The card as a PNG, base64. */
  png: string;
};

export type Mailer = (mail: CardMail) => Promise<void>;

const escapeHtml = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

/** The subject and the two bodies of the email. Kept apart from the sending so it can be tested. */
export function cardMessage(mail: Pick<CardMail, "name" | "eventName">) {
  const name = escapeHtml(mail.name);
  const event = escapeHtml(mail.eventName);
  const lines = [
    `Hi ${mail.name},`,
    `Thanks for coming to ${mail.eventName}. Your card is attached, and it is yours to keep and share.`,
    "The next event will be listed at https://claudecapetown.com/events/",
    "You got this email because you asked for your card at the event. Your address was used for this one email and has not been kept by the community.",
    "Claude Community Cape Town is run by volunteers.",
  ];
  const html = [
    `<div style="font-family: Georgia, serif; color: #141413; max-width: 540px; margin: 0 auto;">`,
    `<p>Hi ${name},</p>`,
    `<p>Thanks for coming to ${event}. Here is your card. It is yours to keep and share.</p>`,
    `<p><img src="cid:card" width="540" alt="Your card from ${event}" style="width: 100%; max-width: 540px; height: auto; border-radius: 12px;"></p>`,
    `<p>The next event will be listed at <a href="https://claudecapetown.com/events/">claudecapetown.com</a>.</p>`,
    `<p style="font-size: 13px; color: #6b6a65;">You got this email because you asked for your card at the event. Your address was used for this one email and has not been kept by the community. Claude Community Cape Town is run by volunteers.</p>`,
    `</div>`,
  ].join("");
  return { subject: `Your card from ${mail.eventName}`, text: lines.join("\n\n"), html };
}

/** Sends through Resend. Returns null when the secrets are not set, which turns the feature off. */
export function resendMailer(apiKey: string, from: string): Mailer | null {
  if (!apiKey || !from) return null;
  return async (mail) => {
    const res = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        from,
        to: [mail.to],
        ...cardMessage(mail),
        attachments: [
          // Once to show inside the message, once as a file to save.
          { filename: "card.png", content: mail.png, content_type: "image/png", content_id: "card" },
          { filename: "claude-community-card.png", content: mail.png, content_type: "image/png" },
        ],
      }),
      signal: AbortSignal.timeout(10_000),
    });
    // Only the status goes into the error: the reply could repeat the address.
    if (!res.ok) throw new Error(`email service answered ${res.status}`);
  };
}
