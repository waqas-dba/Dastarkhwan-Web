import type { CustomerPolicyKind } from "@/features/storefront/customerPolicies";

/**
 * Starter outlines for the shop's own Privacy Policy and Ordering
 * Terms (Lane B clause outlines: Privacy 13 clauses, Terms 16).
 *
 * These are prompts, not legal advice and not a promise that the
 * finished text follows any law. Every shop-specific fact is a
 * bracketed prompt like [your shop name]: publishing is blocked
 * (editor and server) while any bracketed prompt remains, so a shop
 * cannot publish the outline by accident.
 *
 * Conditional sections (delivery, pickup, dine-in table QR, cash on
 * delivery) start with a bracketed delete-this-section prompt: the
 * editor does not read per-branch channel/delivery settings, so the
 * shop keeps only the sections for services it really offers and
 * deletes the rest. Nothing here names a statute, a court, or a
 * province, so the same outline is safe to start from in AJK and in
 * every province; the shop fills in its own place and contact facts.
 */

const privacyTemplate = `Privacy Policy

1. The short version
We use your name, mobile number and order details only to take, make and hand over your order, and to answer you if something goes wrong. [Delete this sentence if it is not true for your shop: We do not sell your personal information.] We send offers only if you agree to them. To ask about your information, call us: [your public phone number].

2. Who we are
This Privacy Policy is for [your shop name], [branch name and address, city]. You can reach us at [your public phone number] and [your public email, or delete this part]. The ordering pages run on Dastarkhwan software. Dastarkhwan provides the software; our shop is responsible for your food, your order and how we use your information.

3. What information we collect
When you order, we collect your name, mobile number and the food you ordered. [Delete the parts that do not fit your shop: For delivery we also collect your delivery address, a nearby landmark if you give one, and any delivery notes. For pickup we collect your name and mobile number so we can tell you when your food is ready. For table ordering we collect your table, your order, and your name and mobile number if you choose to give them.]
If you contact us about a problem, we keep what you tell us so we can fix it.
[Delete this sentence if it is not true for your shop: We do not ask for your CNIC.] [Delete this sentence if it is not true for your shop: We do not collect card details on these ordering pages.]

4. Why we use your information
We use your information to take your order, prepare your food, hand it over or deliver it, contact you about your order, give you a receipt, answer complaints, keep our accounts, and make our menu and service better. We use it for offers only when you have agreed to offers.

5. Location and storage on your phone
Our ordering pages save small things on your phone so they work, like your cart and the branch you chose. [Delete this part if your shop does not use location: If you tap to use your location, we use it only to help choose a branch or check delivery. You can always choose your city, area and branch yourself instead. We do not keep your exact location after your order.] [Delete this sentence if your shop uses no other tracking: We do not use advertising trackers on these pages.]

6. Who we share your information with
Only our staff who need it for your order can see your information. [Delete the parts that do not fit your shop: Our delivery rider sees your name, mobile number and delivery address for your delivery. If you tap to continue on WhatsApp, the order details you send go to WhatsApp and to us there.]
Dastarkhwan and its hosting provider process your information to run the ordering pages. [Write where the service is hosted if you know it, for example: The service is hosted in [country]. Or delete this sentence.]
We share information with authorities or courts only when the law requires it. [Delete this sentence if it is not true for your shop: We do not sell your personal information.]

7. Messages we send you
We may call or message you about your order, for example to confirm it or tell you it is ready or on its way. Offers are different: we send offers only if you agreed, and you can tell us to stop at any time by [how to stop offers, for example: replying STOP or calling us].

8. How long we keep your information
We keep order and receipt records for [how long, for example: two years] for our accounts and to answer questions about past orders. We keep complaint records for [how long]. We keep your details for offers only until you tell us to stop. After these times we delete the information or remove the parts that identify you, unless we must keep it longer for accounts or the law.

9. How we keep your information safe
[Delete this sentence if it is not true for your shop: We limit who on our team can see customer information, and the ordering pages use passwords and protected connections.] No system can promise perfect safety. Please keep your order number and any codes we send you private, and tell us at once if you think someone else used your details.

10. Your choices
You can ask us to show you the information we hold about you, correct it if it is wrong, or delete it where we are able to. Some records, like receipts, we may need to keep for accounts or the law, and we will tell you if that is the case. You can also tell us to stop sending offers at any time. To ask, contact us at [your public phone number or email]. We will answer within [how many days, for example: seven days].

11. Children
Ordering is meant for adults ordering for themselves or their household. If you believe a child gave us personal information without a parent or guardian knowing, contact us and we will delete it where we can.

12. Changes to this policy
If we change this policy, the new version will be shown on our ordering pages before it applies to new orders. Orders already placed stay under the policy and terms shown when the order was placed. [Check this sentence with your lawyer and delete or change it if it is not true for your shop.] [Write the date this version starts, for example: This version starts on [date].]

13. Contact us
Questions about privacy: [your shop name], [branch address, city], phone [your public phone number] [and email: your public email, or delete this part]. If you are not happy with our answer, you keep every right the law gives you.`;

const termsTemplate = `Ordering Terms

1. The short version
You see the full price, including delivery charges and any tax or service charge, before you confirm your order. [Delete the parts that do not fit your shop: For delivery orders you pay cash when your food arrives.] Please check your food when you get it. If something is wrong or missing, call us within [how long, for example: two hours] on [your public phone number] and we will put it right. [Delete or change this promise if your shop does not do this.] Nothing in these terms takes away rights the law gives you.

2. Who you buy from
You buy from [your shop name], [branch name and address, city], phone [your public phone number]. [If your shop has a food licence and you want to show it, write: Food licence number: [licence number]. Or delete this sentence.] Dastarkhwan provides the ordering software only; our shop makes and sells the food.

3. Menu, prices and deals
Prices are in rupees (Rs.) and are shown on the menu before you order. Prices can differ between branches. Any tax, service charge and delivery charge is shown in your total before you confirm. Photos show the kind of food, and the serving may look a little different. An item can sell out; if that happens we will contact you before making your order. Deals and discounts show their real saving and any conditions or end date with the deal.

4. Allergies and food information
Where we show ingredients or allergy information, please read it before ordering. [Check this list and delete or change any ingredient your kitchen does not handle.] Our kitchen handles common ingredients like milk, egg, wheat, nuts and spices, so traces can reach other food and we cannot promise any dish is completely free of an ingredient. If you have an allergy, call us on [your public phone number] before ordering so we can tell you what is safe.

5. Placing an order
Choose your food, check your total, and confirm your order with your correct name and mobile number. We may call you to confirm, for example for a large order. Your order is accepted when we confirm it. If we cannot accept it, we will tell you and you will not be charged. If a price was clearly shown wrong by mistake, we will contact you before making the order and you can cancel free of charge. Keep your order number and receipt; they show what you ordered and paid.

6. Delivery
[Delete this whole section if your shop does not offer delivery.]
We deliver to [the areas you deliver to]. The delivery charge is [the charge, or how it is worked out] and is shown in your total before you confirm. [Write your minimum order for delivery, or delete this sentence: The smallest delivery order is Rs. [amount].] Delivery times we give are estimates, not promises; traffic and weather can delay us. Please give a correct address and keep your phone reachable. If we cannot reach you or the address is wrong, we may be unable to deliver, and section 10 explains what happens then.

7. Pickup
[Delete this whole section if your shop does not offer pickup.]
Collect your order from [branch name and address]. We will tell you when it is ready. Please give your order number when you collect. We hold ready food for [how long, for example: 30 minutes]; after that we may have to remake or cancel it, and section 10 explains what happens then.

8. Ordering at your table
[Delete this whole section if your shop does not offer table QR ordering.]
At tables with our QR code, scan the code to see the menu and send your order from your phone. Check the table number shown is your table before sending. You pay [how table orders are paid, for example: at the counter when you finish]. If anything is wrong, please tell our staff at once so we can fix it while you are here. [Delete this sentence if your shop never checks location for table orders: We may ask your phone to confirm you are at the shop; you can also ask our staff to help you order.]

9. Paying cash on delivery
[Delete this whole section if your shop does not take cash on delivery.]
For delivery orders you pay the exact total shown when you confirmed, in cash, when your food arrives. Please try to keep smaller notes ready, as the rider may not carry much change. [Delete this sentence if it is not true for your shop: We do not take card or online payment on these ordering pages.] We give a receipt for your order; please keep it.

10. Changes and cancellations
To change or cancel, call us as soon as you can on [your public phone number]. If we have not accepted or started making your order, you can cancel free of charge. If your food is already being made or is on its way, we may not be able to cancel, or may charge for food already made: [write exactly what your shop charges in that case, or write: we do not charge for cancelling]. If we cancel your order for any reason, we refund anything you already paid for food you did not receive. [Delete or change this sentence if it is not true for your shop.]

11. Wrong, missing, damaged or unsafe food, and refunds
Please check your food as soon as you get it. If an item is wrong, missing, damaged or not safe to eat, call us within [how long, for example: two hours] on [your public phone number]. We will replace the item or refund its price; if the mistake was ours, we also refund or do not charge the delivery charge for that order. [Delete or change this promise if your shop does not do this.] A photo or your receipt helps us check quickly, but you can still complain without one. Cash refunds are given [how and when, for example: in cash at the branch, or by the rider on the next visit, within three days]. This section does not take away any right the law gives you.

12. Complaints
If you are unhappy, please contact us first: [your shop name], phone [your public phone number] [and email: your public email, or delete this part]. We will confirm we received your complaint and answer within [how many days, for example: three working days]. If we cannot settle it, you keep every right and remedy the law gives you.

13. What we ask of you
Please give a correct mobile number and address, be reachable, and pay for orders you accepted. Fake orders harm a small shop; if orders from a number are repeatedly fake or refused without reason, we may call to confirm before accepting, or refuse further orders from that number.

14. Our responsibility
We are responsible for the food we sell and the service we promise in these terms. Nothing in these terms removes or limits responsibility that the law does not allow us to remove or limit. Menu times and delivery times are estimates, and items can sell out, as explained above.

15. Changes to these terms
If we change these terms, the new version will be shown before you order and applies only to orders placed after the change. Orders already placed stay under the terms you agreed to when you placed them. [Write the date this version starts, for example: This version starts on [date].]

16. Where these terms apply
These terms are for orders from [your shop name] in [your city and area]. [Ask a qualified lawyer to check this section for your shop before publishing, then replace this prompt with the wording they approve.]`;

export function policyStarterTemplate(kind: CustomerPolicyKind): string {
  return kind === "PrivacyPolicy" ? privacyTemplate : termsTemplate;
}
