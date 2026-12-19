# APIWatch Pro submission materials

## Four-minute demonstration

Use an isolated demo workspace with an authorized endpoint, existing scheduled observations and a draft status page. Have the [captured screens](../README.md#what-works) available. Run `npm run test:alerts` beforehand for the controlled outage. Label fixture evidence clearly. Keep configuration, tokens and personal data off screen.

**0:00–0:35 · Dashboard**

“An API can fail while nobody is watching the dashboard. I built APIWatch Pro to run checks in the background, help a team investigate a failure and let customers see approved updates. Here I can see which workspace I’m in and when the service was last checked.”

**0:35–1:15 · Monitor details**

“I’ll open this monitor and show the request method, expected response and schedule. A manual check lets me validate the setup. Scheduled observations drive availability. I’ll close this tab now. The monitoring worker runs in a separate process, so it can continue checking the endpoint.”

**1:15–2:10 · Incidents and alerts**

“In this controlled test, the endpoint starts healthy and then returns 503. We configured three consecutive failures to confirm an incident. The first two give us evidence to investigate. The third opens the incident. A fourth failure belongs to the same outage. Two consecutive successful responses confirm recovery. Here are the timeline and the corresponding alert history. The test uses simulated external delivery.”

**2:10–2:50 · Analytics and certificates**

“I’ll reopen the monitor and compare the scheduled timestamps. I look at coverage alongside availability because a missing observation doesn’t tell me whether the service was healthy. The latency chart helps me distinguish slow responses from outright failures. In the certificate inventory I can also see expiry information before a certificate becomes a problem.”

**2:50–3:30 · Reports and public status**

“I’ll open a generated report and show the PDF and CSV options. Downloads require authorization. Now I’ll preview the public page and show the selected service names. I can publish this demo page, open it in a private window and unpublish it. Refreshing that window should now return a missing page.”

**3:30–4:00 · Architecture**

“MongoDB stores monitor settings and observations. Redis and BullMQ coordinate scheduled work. Socket.IO tells authorized dashboards when to refresh. Separate processes handle notifications and reports. I verified these paths locally. The remaining release checks include running the containers in CI and testing the hosted services.”

## Interview guide

- **Why separate workers?** Slow checks and document generation can outlive a browser request. Workers read saved configuration and reconcile schedules after restarts. Changing a target invalidates prior check state.
- **How are tenants isolated?** A workspace ID identifies the requested scope. The API checks membership and permissions before reading or changing data. Sockets and private downloads also require authorization.
- **How do you limit outbound request risk?** Validate destinations and DNS results, pin connections to approved addresses and check redirects. Restrict credentials to HTTPS and avoid forwarding sensitive request data across origins.
- **How do you interpret latency anomalies?** Compare successful timings with a historical median and median absolute deviation. A slow observation can be unusual without meeting the failure threshold for an incident.
- **What limits scaling?** The proposed deployment shares private files on one persistent disk. Multiple instances would need shared storage and coordinated real-time delivery. Raw history retention also limits long-range analytics.

## Resume

**APIWatch Pro | MERN, TypeScript, Redis, BullMQ, Socket.IO, Docker**

A multi-workspace API monitoring application that connects scheduled checks with incident response and public service updates.

- Built background HTTP and TLS monitoring with failure confirmation, automatic recovery and alert delivery history.
- Implemented workspace permissions, encrypted monitor credentials and access-controlled PDF and CSV exports.
- Developed real-time dashboards for latency, availability and incident timelines, with separate public status pages.
- Verified the release locally with 101 automated tests and five Playwright workflows, including a controlled outage and recovery.

## Internship email draft

Use only after the reviewed release is available at the repository link.

**To** career@frigga.cloud

**Subject** Internship project submission — APIWatch Pro — Aditya Dinesh Pawar

Dear Frigga Hiring Team,

I’m submitting APIWatch Pro for your internship assessment. The application monitors APIs in the background, tracks incidents through recovery and lets teams share selected service updates with customers.

The [GitHub repository](https://github.com/adityapawar441/APIWatch-Pro) includes setup instructions, architecture diagrams, screenshots and local verification results. I’d be happy to demonstrate the controlled outage workflow and explain the design decisions behind it.

Thank you for your time and consideration.

Best regards,\
Aditya Dinesh Pawar

## Before submission

- [ ] Review historical Redis data exposure, rotate affected secrets and resolve any required history cleanup.
- [ ] Complete the [Code0 evidence record](CODE0-USAGE.md) with genuine sessions.
- [ ] Review local changes and obtain authorization before publishing. Verify the submitted revision, CI results and repository access.
- [ ] If hosting is authorized, run the [deployment checks](../README.md#hosting-plan) and add only verified application links.
- [ ] Rehearse the demo and review the draft before sending.
