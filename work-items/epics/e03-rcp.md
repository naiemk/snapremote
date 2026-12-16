# Epic: E03 RCP — Recipients and addresses

Status: todo · Starts: M1

## Outcome

A buyer keeps an address book of family members in Iran, each with one or more addresses that are validated against our service areas on a map, and with delivery preferences. Recipient PII is encrypted.

## Risks

- Iranian addresses are descriptive (street, alley, plaque, unit); geocoding alone is not enough.
- Recipient phone numbers are sensitive (D-15).

## Stories

- [RCP-01](../stories/rcp-01-recipient-address-book.md): Recipient address book (M1)
- [RCP-02](../stories/rcp-02-addresses-with-map-pin-and-service-area.md): Addresses with map pin and service-area check (M1)
- [RCP-03](../stories/rcp-03-recipient-delivery-preferences.md): Recipient delivery preferences (M1)
- [RCP-04](../stories/rcp-04-recipient-confirmation-by-sms.md): Recipient confirmation by SMS (M2)

## Tasks

Broken down into tasks before the epic's milestone starts.

## Spec pointers

- docs/01-product.md §6
- docs/03-ux.md F6
- docs/05-architecture.md §4
